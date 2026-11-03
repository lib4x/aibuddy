import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";

import type { ProactiveAssessment, ProactiveEvaluationInput } from "@aibuddy/common";
import {
  createProactiveAssessmentService,
  PROACTIVE_ASSESSMENT_PROMPT_VERSION,
  type NudgeContext,
} from "@aibuddy/core";
import { createEventTriggerService } from "@aibuddy/trigger";

import type { Database } from "../db";
import * as schema from "../db/schemas";
import { createChatRepository } from "../repositories/chat-repository";
import { createNudgeContextRepository } from "../repositories/nudge-context-repository";
import {
  createProactiveEvaluationRepository,
  type ProactiveEvaluationRepository,
} from "../repositories/proactive-evaluation-repository";
import { createTriggerRepository } from "../repositories/trigger-repository";
import { createNudgeTriggerHandler } from "../services/nudge-trigger-handler";
import { createNudgeObservationService } from "../services/proactive/nudge-observation-service";
import {
  createProactiveEvaluationService,
  type ProactiveEvaluationServiceDeps,
} from "../services/proactive/proactive-evaluation-service";

function createObservationHarness(
  db: Database,
  deps: ProactiveEvaluationServiceDeps & { repo: ProactiveEvaluationRepository },
) {
  return {
    ...createNudgeObservationService({
      repo: deps.repo,
      context: createNudgeContextRepository(db),
    }),
    ...createProactiveEvaluationService(deps),
  };
}

function proposal(input: ProactiveEvaluationInput): ProactiveAssessment {
  const unresolved = { status: "unknown" as const, reason: "Coverage is incomplete", evidence_ids: [] };
  return {
    decision: "ignore",
    summary: "No concrete follow-up objective in the supplied history",
    evidence: input.evidence.slice(0, 2).map(({ id, source, fact }) => ({ id, source, fact })),
    checks: {
      relevance: { status: "pass", reason: "Current conversation", evidence_ids: ["host.activity"] },
      action_basis: { status: "fail", reason: "No concrete objective identified", evidence_ids: ["host.activity"] },
      authorization: unresolved,
      readiness: unresolved,
      ownership: unresolved,
      boundaries: unresolved,
      holds: unresolved,
      necessity: unresolved,
    },
    rule_assessments: input.scenario.rules
      .filter((rule) => rule.enabled)
      .map((rule) => ({
        rule_id: rule.id,
        status: "unknown",
        reason: "No verified follow-up objective",
        evidence_ids: ["host.activity"],
      })),
    existing_task_id: null,
    action_contract: null,
    wake_condition: null,
    human_question: null,
    missing_evidence: [],
  };
}

test("proactive observations persist proposals without dispatching them", async (t) => {
  const pg = new PGlite();
  try {
    const journal = JSON.parse(readFileSync(new URL("../../drizzle/meta/_journal.json", import.meta.url), "utf8")) as {
      entries: { tag: string }[];
    };
    for (const entry of journal.entries)
      await pg.exec(readFileSync(new URL(`../../drizzle/${entry.tag}.sql`, import.meta.url), "utf8"));
    const db = drizzle(pg, { schema }) as unknown as Database;
    const repo = createProactiveEvaluationRepository(db);
    const chat = createChatRepository(db);
    const owner = randomUUID(),
      nudge = randomUUID();
    await db.insert(schema.user).values({ id: owner, name: "Owner", email: "observe@test.example" });
    await db.insert(schema.agent).values({ id: nudge, name: "Nudge", slug: "observe-nudge", modelId: "test-model" });

    async function context(): Promise<NudgeContext> {
      const [row] = await db
        .insert(schema.chatConversation)
        .values({ type: "channel", createdBy: owner, nudgeAgentId: nudge })
        .returning();
      const conversation = await chat.findConversationById(row.id);
      assert.ok(conversation);
      return { conversation, modelId: "test-model", instructions: "Do not use as a system policy", messages: [] };
    }
    async function row(id: string) {
      return (
        await db.select().from(schema.proactiveEvaluation).where(eq(schema.proactiveEvaluation.occurrenceId, id))
      )[0];
    }

    await t.test("wake permission requires verified owner and agent memberships", async () => {
      const ctx = await context();
      assert.equal(await createNudgeContextRepository(db).canWake(ctx.conversation.id, owner, nudge), false);
      await db.insert(schema.chatMember).values([
        { conversationId: ctx.conversation.id, memberType: "user", userId: owner, role: "owner" },
        { conversationId: ctx.conversation.id, memberType: "agent", agentId: nudge },
      ]);
      assert.equal(await createNudgeContextRepository(db).canWake(ctx.conversation.id, owner, nudge), true);
      await db.delete(schema.chatMember).where(eq(schema.chatMember.userId, owner));
      assert.equal(await createNudgeContextRepository(db).canWake(ctx.conversation.id, owner, nudge), false);
    });

    await t.test("idempotent enqueue freezes context and versions; evaluation has no action side effects", async () => {
      const occurrenceId = randomUUID();
      const ctx = await context();
      let calls = 0;
      const assessor = createProactiveAssessmentService({
        model: {
          async generate(input) {
            calls++;
            return proposal(input);
          },
        },
      });
      const observer = createObservationHarness(db, { repo, assessor });
      await observer.enqueue(occurrenceId, ctx);
      const before = await row(occurrenceId);
      await observer.enqueue(occurrenceId, { ...ctx, modelId: "another-model" });
      assert.equal((await row(occurrenceId)).modelId, "test-model");
      assert.equal((await row(occurrenceId)).input.capturedAt, before.input.capturedAt);
      assert.equal(before.promptVersion, PROACTIVE_ASSESSMENT_PROMPT_VERSION);
      assert.deepEqual(before.input.coverage, { holds: "partial", ownership: "partial" });
      assert.equal(calls, 0);
      await observer.processDue();
      await observer.processDue();
      const result = await row(occurrenceId);
      assert.equal(calls, 1);
      assert.equal(result.status, "valid");
      assert.equal(result.result?.proposedDecision?.decision, "ignore");
      assert.equal(result.disposition, "recorded_only");
      assert.equal((await db.select().from(schema.chatMessage)).length, 0);
      assert.equal((await db.select().from(schema.chatWakeAction)).length, 0);
    });

    await t.test("unsafe proposals remain visible as rejected, not as ignore or dispatched work", async () => {
      const occurrenceId = randomUUID();
      const observer = createObservationHarness(db, {
        repo,
        assessor: createProactiveAssessmentService({
          model: {
            async generate(input) {
              const output = proposal(input);
              output.decision = "act";
              for (const check of Object.values(output.checks)) {
                check.status = "pass";
                check.evidence_ids = ["host.binding", "host.activity"];
              }
              output.rule_assessments[0].status = "matched";
              output.rule_assessments[0].evidence_ids = ["host.binding", "host.activity"];
              output.action_contract = {
                goal: "Send a reminder",
                authorization_rule_ids: ["nudge.bound_followup"],
                scope: input.scenario.scopeIds,
                allowed_actions: ["chat.remind"],
                excluded_actions: ["external.send"],
                completion_conditions: ["One reminder"],
                stop_conditions: ["Any human stop"],
                deduplication_key: input.businessKey,
              };
              return output;
            },
          },
        }),
      });
      await observer.enqueue(occurrenceId, await context());
      await observer.processDue();
      const result = await row(occurrenceId);
      assert.equal(result.status, "rejected");
      assert.equal(result.result?.proposedDecision?.decision, "act");
      assert.ok(result.result?.issues.some((issue) => issue.code === "unknown_holds"));
      assert.equal((await db.select().from(schema.chatWakeAction)).length, 0);
    });

    await t.test("malformed output and model faults are separate persisted states", async () => {
      for (const status of ["invalid_output", "model_error"] as const) {
        const occurrenceId = randomUUID();
        const observer = createObservationHarness(db, {
          repo,
          assessor: createProactiveAssessmentService({
            model: {
              async generate() {
                if (status === "model_error") throw new Error("provider offline");
                return { decision: "act" };
              },
            },
          }),
        });
        await observer.enqueue(occurrenceId, await context());
        await observer.processDue();
        assert.equal((await row(occurrenceId)).status, status);
        assert.equal((await row(occurrenceId)).result?.proposedDecision, null);
      }
    });

    await t.test("expired leases are reclaimable and stale results cannot overwrite the new owner", async () => {
      const occurrenceId = randomUUID();
      const observer = createObservationHarness(db, { repo });
      await observer.enqueue(occurrenceId, await context());
      const first = await repo.claim(Date.now());
      assert.ok(first);
      await db
        .update(schema.proactiveEvaluation)
        .set({ leaseUntil: new Date(0) })
        .where(eq(schema.proactiveEvaluation.id, first.id));
      const second = await repo.claim(Date.now());
      assert.ok(second);
      const result = await createProactiveAssessmentService({
        model: {
          async generate(input) {
            return proposal(input);
          },
        },
      }).evaluate(second.input, second.modelId);
      assert.equal(await repo.complete(first.id, first.token, result), "lease_lost");
      assert.equal((await row(occurrenceId)).status, "running");
      assert.equal(await repo.complete(second.id, second.token, result), "saved");
      assert.equal((await row(occurrenceId)).status, "valid");
    });

    await t.test("aborted assessments can resume, but repeated abandoned leases exhaust their budget", async () => {
      const occurrenceId = randomUUID();
      const observer = createObservationHarness(db, { repo });
      await observer.enqueue(occurrenceId, await context());
      const first = await repo.claim(Date.now());
      assert.ok(first);
      await repo.recover(first.id, first.token, "shutdown");
      assert.equal((await row(occurrenceId)).status, "pending");
      assert.equal((await row(occurrenceId)).attempts, 0);
      for (let i = 0; i < 3; i++) {
        const lease = await repo.claim(Date.now());
        assert.ok(lease);
        await db
          .update(schema.proactiveEvaluation)
          .set({ leaseUntil: new Date(0) })
          .where(eq(schema.proactiveEvaluation.id, lease.id));
      }
      assert.equal(await repo.claim(Date.now()), null);
      assert.equal((await row(occurrenceId)).status, "model_error");
      assert.equal((await row(occurrenceId)).result?.proposedDecision, null);
    });

    await t.test("renewal failures consume budget and back off while shutdown refunds its attempt", async () => {
      const occurrenceId = randomUUID();
      const observer = createObservationHarness(db, { repo });
      await observer.enqueue(occurrenceId, await context());
      for (let attempt = 1; attempt <= 3; attempt++) {
        const lease = await repo.claim(Date.now());
        assert.ok(lease);
        assert.equal(
          await repo.recover(lease.id, lease.token, "renewal_failed"),
          attempt === 3 ? "exhausted" : "retry_scheduled",
        );
        const stored = await row(occurrenceId);
        assert.equal(stored.attempts, attempt);
        if (attempt < 3) {
          assert.equal(await repo.claim(Date.now()), null);
          await db
            .update(schema.proactiveEvaluation)
            .set({ nextAttemptAt: new Date(0) })
            .where(eq(schema.proactiveEvaluation.id, lease.id));
        } else assert.equal(stored.status, "model_error");
      }
    });
    await t.test(
      "stage tracing follows the persisted evaluation into the nested assessment without content or tokens",
      async () => {
        const occurrenceId = randomUUID();
        const stages: import("@aibuddy/core").PipelineEvent[] = [];
        const observer = createObservationHarness(db, {
          repo,
          onStage: (event) => {
            stages.push(event);
          },
          assessor: createProactiveAssessmentService({ model: { generate: async (input) => proposal(input) } }),
        });
        await observer.enqueue(occurrenceId, await context());
        await observer.processDue();
        const saved = await row(occurrenceId);
        assert.ok(stages.some((event) => event.pipeline === "evaluation" && event.evaluationId === saved.id));
        assert.ok(
          stages.some(
            (event) => event.pipeline === "assessment" && event.evaluationId === saved.id && event.stage === "assess",
          ),
        );
        assert.ok(stages.every((event) => !("token" in event) && !("input" in event) && !("modelOutput" in event)));
      },
    );

    await t.test("worker distinguishes heartbeat failure from graceful shutdown", async (sub) => {
      sub.mock.timers.enable({ apis: ["setInterval"] });
      try {
        const occurrenceId = randomUUID();
        await createObservationHarness(db, { repo }).enqueue(occurrenceId, await context());
        async function run(abort?: AbortController) {
          let started!: () => void;
          const ready = new Promise<void>((resolve) => {
            started = resolve;
          });
          const worker = createProactiveEvaluationService({
            repo: abort
              ? repo
              : {
                  ...repo,
                  renew: async () => {
                    throw new Error("temporary renewal failure");
                  },
                },
            onStage: () => {},
            assessor: {
              evaluate: async (_input, _model, signal) =>
                new Promise<import("@aibuddy/common").ProactiveAssessmentResult>((_resolve, reject) => {
                  signal!.addEventListener("abort", () => reject(signal!.reason), { once: true });
                  started();
                }),
            },
          });
          const running = worker.processDue(abort?.signal);
          await ready;
          if (abort) abort.abort("shutdown");
          else sub.mock.timers.tick(30_000);
          await running;
        }
        await run();
        assert.equal((await row(occurrenceId)).attempts, 1);
        assert.equal((await row(occurrenceId)).status, "pending");
        await db
          .update(schema.proactiveEvaluation)
          .set({ nextAttemptAt: new Date(0) })
          .where(eq(schema.proactiveEvaluation.occurrenceId, occurrenceId));
        await run(new AbortController());
        assert.equal((await row(occurrenceId)).attempts, 1);
        const remaining = await repo.claim(Date.now());
        assert.ok(remaining);
        await repo.complete(remaining.id, remaining.token, {
          status: "model_error",
          proposedDecision: null,
          modelOutput: null,
          issues: [],
          error: "test cleanup",
          disposition: "recorded_only",
        });
      } finally {
        sub.mock.timers.reset();
      }
    });

    await t.test("pending jobs never silently use a different prompt version", async () => {
      const occurrenceId = randomUUID();
      const ctx = await context();
      const observer = createObservationHarness(db, {
        repo,
        assessor: {
          async evaluate() {
            assert.fail("wrong prompt version must not run");
          },
        },
      });
      await observer.enqueue(occurrenceId, ctx);
      await db
        .update(schema.proactiveEvaluation)
        .set({ promptVersion: "unsupported-version" })
        .where(eq(schema.proactiveEvaluation.occurrenceId, occurrenceId));
      await observer.processDue();
      assert.equal((await row(occurrenceId)).status, "invalid_input");
      assert.equal((await row(occurrenceId)).result?.issues[0].code, "prompt_version_mismatch");
    });

    await t.test(
      "Nudge enqueues observation independently; observation storage failure does not block its existing policy",
      async () => {
        for (const failEnqueue of [false, true]) {
          const ctx = await context();
          let nativeCalls = 0,
            modelCalls = 0;
          const observer = createObservationHarness(db, {
            repo,
            assessor: createProactiveAssessmentService({
              model: {
                async generate(input) {
                  modelCalls++;
                  return proposal(input);
                },
              },
            }),
          });
          const userMessage = await chat.sendMessage(ctx.conversation.id, owner, "Thank you, this is done.");
          const [occurrence] = await db
            .select()
            .from(schema.triggerOccurrence)
            .where(eq(schema.triggerOccurrence.eventId, userMessage.id));
          await db
            .update(schema.triggerOccurrence)
            .set({ dueAt: new Date(0) })
            .where(eq(schema.triggerOccurrence.id, occurrence.id));
          const handler = createNudgeTriggerHandler({
            db,
            observer: failEnqueue
              ? {
                  async enqueue() {
                    throw new Error("observation storage offline");
                  },
                }
              : observer,
            policy: {
              async evaluate() {
                nativeCalls++;
                return { kind: "ignore", reason: "completed" };
              },
            },
          });
          await createEventTriggerService({ repo: createTriggerRepository(db), dispatcher: handler }).processDue();
          assert.equal(nativeCalls, 1);
          assert.equal(modelCalls, 0);
          assert.equal(
            (await db.select().from(schema.chatNudgeRun).where(eq(schema.chatNudgeRun.id, occurrence.id))).length,
            1,
          );
          if (!failEnqueue) {
            assert.equal((await row(occurrence.id)).status, "pending");
            await observer.processDue();
            assert.equal(modelCalls, 1);
            assert.equal((await row(occurrence.id)).status, "valid");
          } else assert.equal(await row(occurrence.id), undefined);
        }
      },
    );
  } finally {
    await pg.close();
  }
});
