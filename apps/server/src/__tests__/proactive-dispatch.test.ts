import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";

import type { ProactiveAssessment, ProactiveEvaluationInput } from "@aibuddy/common";
import {
  CHAT_REMINDER_EXCLUSIONS,
  CHAT_REMINDER_STOPS,
  createProactiveAssessmentService,
  createProactiveControlService,
  createProactiveDispatchService,
} from "@aibuddy/core";

import type { Database } from "../db";
import * as schema from "../db/schemas";
import { createChatRepository } from "../repositories/chat-repository";
import { createNudgeContextRepository } from "../repositories/nudge-context-repository";
import { createNudgeTriggerRepository } from "../repositories/nudge-trigger-repository";
import { createProactiveControlRepository } from "../repositories/proactive-control-repository";
import { createProactiveDispatchRepository } from "../repositories/proactive-dispatch-repository";
import { createProactiveEvaluationRepository } from "../repositories/proactive-evaluation-repository";
import { createTriggerRepository } from "../repositories/trigger-repository";
import { createNudgeTriggerHandler } from "../services/nudge-trigger-handler";
import { createNudgeObservationService } from "../services/proactive/nudge-observation-service";
import { createProactiveEvaluationService } from "../services/proactive/proactive-evaluation-service";

function proposal(input: ProactiveEvaluationInput): ProactiveAssessment {
  const refs = input.evidence.map((item) => item.id);
  const check = {
    status: "pass" as const,
    reason: "Verified bounded reminder with reviewed controls",
    evidence_ids: refs,
  };
  return {
    decision: "act",
    summary: "Publish a bounded internal reminder",
    evidence: input.evidence.map(({ id, source, fact }) => ({ id, source, fact })),
    checks: {
      relevance: check,
      action_basis: check,
      authorization: check,
      readiness: check,
      ownership: check,
      boundaries: check,
      holds: check,
      necessity: check,
    },
    rule_assessments: input.scenario.rules
      .filter((rule) => rule.enabled)
      .map((rule) => ({
        rule_id: rule.id,
        status: "matched",
        reason: "Bound conversation and concrete reminder request",
        evidence_ids: refs,
      })),
    action_contract: {
      goal: "Please review the outstanding item",
      authorization_rule_ids: ["nudge.bound_followup"],
      scope: [input.event.scopeId],
      allowed_actions: ["chat.remind"],
      excluded_actions: [...CHAT_REMINDER_EXCLUSIONS],
      completion_conditions: ["chat.reminder.persisted"],
      stop_conditions: [...CHAT_REMINDER_STOPS],
      deduplication_key: input.businessKey,
    },
    existing_task_id: null,
    wake_condition: null,
    human_question: null,
    missing_evidence: [],
  };
}

test("atomic proactive dispatch and bounded local reminder adapter", async (t) => {
  const pg = new PGlite();
  try {
    const journal = JSON.parse(readFileSync(new URL("../../drizzle/meta/_journal.json", import.meta.url), "utf8")) as {
      entries: { tag: string }[];
    };
    for (const entry of journal.entries)
      await pg.exec(readFileSync(new URL("../../drizzle/" + entry.tag + ".sql", import.meta.url), "utf8"));
    const db = drizzle(pg, { schema }) as unknown as Database;
    const chat = createChatRepository(db);
    const controls = createProactiveControlRepository(db);
    const human = createProactiveControlService(controls);
    const repo = createProactiveDispatchRepository(db);
    const owner = randomUUID(),
      nudge = randomUUID();
    await db.insert(schema.user).values({ id: owner, name: "Owner", email: "dispatch@test.example" });
    await db.insert(schema.agent).values({ id: nudge, name: "Nudge", slug: "dispatch-nudge", modelId: "test" });
    const assessmentRepo = createProactiveEvaluationRepository(db);
    const service = (enabled = true, reserveOnly = false) =>
      createProactiveDispatchService({
        repo: reserveOnly ? { ...repo, consumeNext: async () => null } : repo,
        enabled: () => enabled,
      });
    async function prepare(mode: "active" | "observe" = "active", mutate?: (decision: ProactiveAssessment) => void) {
      const [conv] = await db
        .insert(schema.chatConversation)
        .values({ type: "channel", createdBy: owner, nudgeAgentId: nudge })
        .returning();
      await db
        .insert(schema.chatMember)
        .values({ conversationId: conv.id, memberType: "user", userId: owner, role: "owner" });
      await chat.sendMessage(conv.id, owner, "Please remind me to review the outstanding item");
      const snapshot = await controls.loadSnapshot(conv.id);
      await human.reviewCoverage(owner, {
        conversationId: conv.id,
        expectedStateKey: snapshot.stateKey,
        confirmation: "historical_holds_and_ownership_reconciled",
        note: "All known historical instructions and ownership reconciled",
      });
      const conversation = await chat.findConversationById(conv.id);
      assert.ok(conversation);
      const id = randomUUID();
      await createNudgeObservationService({
        repo: assessmentRepo,
        context: createNudgeContextRepository(db),
        mode,
      }).enqueue(id, {
        conversation,
        messages: await createNudgeTriggerRepository(db).getRecentMessages(conv.id),
        modelId: "test",
        instructions: "",
      });
      await createProactiveEvaluationService({
        repo: assessmentRepo,
        assessor: createProactiveAssessmentService({
          model: {
            generate: async (input) => {
              const decision = proposal(input);
              mutate?.(decision);
              return decision;
            },
          },
        }),
      }).processDue();
      const [evaluation] = await db
        .select()
        .from(schema.proactiveEvaluation)
        .where(eq(schema.proactiveEvaluation.occurrenceId, id));
      assert.equal(evaluation.status, "valid");
      return { conv, evaluation };
    }
    async function actions(id: string) {
      return db.select().from(schema.proactiveAction).where(eq(schema.proactiveAction.evaluationId, id));
    }
    async function addHold(id: string) {
      return human.addHold(owner, {
        conversationId: id,
        requirement: "stop",
        reason: "Stop autonomous action",
        requestId: randomUUID(),
      });
    }
    await t.test("publishes exactly one persisted reminder and keeps assessment immutable", async () => {
      const { evaluation } = await prepare();
      let broadcasts = 0;
      const dispatcher = createProactiveDispatchService({
        repo,
        enabled: () => true,
        onPublished: () => {
          broadcasts++;
        },
      });
      await dispatcher.processDue();
      await dispatcher.processDue();
      const [action] = await actions(evaluation.id);
      assert.ok(action);
      assert.equal(action.status, "succeeded");
      assert.equal(broadcasts, 1);
      const messages = await db.select().from(schema.chatMessage).where(eq(schema.chatMessage.id, action.id));
      assert.equal(messages.length, 1);
      assert.deepEqual(messages[0].parts, [
        { type: "text", text: evaluation.result!.proposedDecision!.action_contract!.goal },
      ]);
      assert.deepEqual(
        (await db.select().from(schema.proactiveEvaluation).where(eq(schema.proactiveEvaluation.id, evaluation.id)))[0]
          .result,
        evaluation.result,
      );
      // Simulate redelivery after a lost dispatch acknowledgement, including a terminal prior intent.
      await db
        .update(schema.proactiveEvaluation)
        .set({ dispatchStatus: null })
        .where(eq(schema.proactiveEvaluation.id, evaluation.id));
      await dispatcher.processDue();
      assert.equal((await actions(evaluation.id)).length, 1);
    });
    await t.test("observe records cannot be promoted and disabled execution has no side effects", async () => {
      const observed = await prepare("observe");
      await service().processDue();
      assert.equal((await actions(observed.evaluation.id)).length, 0);
      const active = await prepare();
      await service(false).processDue();
      assert.equal((await actions(active.evaluation.id)).length, 0);
      await service().processDue();
    });
    await t.test("new human stop before reservation rejects the stale proposal", async () => {
      const { conv, evaluation } = await prepare();
      await addHold(conv.id);
      await service().processDue();
      assert.equal((await actions(evaluation.id)).length, 0);
      const [saved] = await db
        .select()
        .from(schema.proactiveEvaluation)
        .where(eq(schema.proactiveEvaluation.id, evaluation.id));
      assert.equal(saved.dispatchStatus, "blocked");
      assert.ok(saved.dispatchIssues?.some((issue) => issue.code === "active_hold"));
    });
    await t.test(
      "pending intent is visible ownership; stop or context changes cancel it before publication",
      async () => {
        for (const change of ["hold", "message", "membership"] as const) {
          const { conv, evaluation } = await prepare();
          await service(true, true).processDue();
          const [intent] = await actions(evaluation.id);
          assert.equal(intent.status, "pending");
          assert.ok(
            (await controls.loadSnapshot(conv.id)).ownership.some(
              (item) => item.id === intent.id && item.kind === "proactive_action",
            ),
          );
          if (change === "hold") await addHold(conv.id);
          else if (change === "message")
            await chat.sendMessage(conv.id, owner, "New information changes the objective");
          else await db.delete(schema.chatMember).where(eq(schema.chatMember.conversationId, conv.id));
          await service().processDue();
          assert.equal((await actions(evaluation.id))[0].status, "cancelled");
          assert.equal(
            (await db.select().from(schema.chatMessage).where(eq(schema.chatMessage.id, intent.id))).length,
            0,
          );
        }
      },
    );
    await t.test("unsupported completion contract cannot turn arbitrary work into a successful reminder", async () => {
      const { evaluation } = await prepare("active", (decision) => {
        decision.action_contract!.completion_conditions = ["All repository changes implemented"];
      });
      await service().processDue();
      assert.equal((await actions(evaluation.id)).length, 0);
      const [saved] = await db
        .select()
        .from(schema.proactiveEvaluation)
        .where(eq(schema.proactiveEvaluation.id, evaluation.id));
      assert.ok(saved.dispatchIssues?.some((issue) => issue.code === "unsupported_contract"));
    });
    await t.test("expired evidence and mutated reservation identity fail closed", async () => {
      const expired = await prepare();
      const old = structuredClone(expired.evaluation.input);
      old.evidence = old.evidence.map((item) => ({ ...item, expiresAt: 1 }));
      await db
        .update(schema.proactiveEvaluation)
        .set({ input: old })
        .where(eq(schema.proactiveEvaluation.id, expired.evaluation.id));
      await service().processDue();
      assert.equal((await actions(expired.evaluation.id)).length, 0);
      const current = await prepare();
      await service(true, true).processDue();
      const [intent] = await actions(current.evaluation.id);
      await db
        .update(schema.proactiveAction)
        .set({ deduplicationKey: "tampered" })
        .where(eq(schema.proactiveAction.id, intent.id));
      await service().processDue();
      assert.equal((await actions(current.evaluation.id))[0].status, "cancelled");
    });

    await t.test("publication fault rolls back message and completion; restart can retry the same intent", async () => {
      const { evaluation } = await prepare();
      await service(true, true).processDue();
      const [intent] = await actions(evaluation.id);
      await pg.exec("alter table chat_message add constraint reject_proactive_message check (false) not valid");
      await service().processDue();
      assert.equal((await actions(evaluation.id))[0].status, "pending");
      assert.equal((await actions(evaluation.id))[0].attempts, 1);
      assert.equal((await db.select().from(schema.chatMessage).where(eq(schema.chatMessage.id, intent.id))).length, 0);
      await pg.exec("alter table chat_message drop constraint reject_proactive_message");
      await db
        .update(schema.proactiveAction)
        .set({ nextAttemptAt: new Date(0) })
        .where(eq(schema.proactiveAction.id, intent.id));
      await service().processDue();
      assert.equal((await actions(evaluation.id))[0].status, "succeeded");
    });
    await t.test("a failed reservation backs off without blocking another scope's reminder", async () => {
      const first = await prepare(),
        second = await prepare();
      await pg.exec(
        "alter table proactive_action add constraint reject_one_reservation check (evaluation_id <> '" +
          first.evaluation.id +
          "'::uuid) not valid",
      );
      try {
        await service().processDue();
        const [failed] = await db
          .select()
          .from(schema.proactiveEvaluation)
          .where(eq(schema.proactiveEvaluation.id, first.evaluation.id));
        assert.equal(failed.dispatchStatus, null);
        assert.equal(failed.dispatchAttempts, 1);
        assert.ok(failed.dispatchNextAttemptAt.getTime() > Date.now());
        assert.equal((await actions(second.evaluation.id))[0].status, "succeeded");
      } finally {
        await pg.exec("alter table proactive_action drop constraint reject_one_reservation");
      }
      await db
        .update(schema.proactiveEvaluation)
        .set({ dispatchNextAttemptAt: new Date(0) })
        .where(eq(schema.proactiveEvaluation.id, first.evaluation.id));
      await service().processDue();
      assert.equal((await actions(first.evaluation.id))[0].status, "succeeded");
    });
    await t.test(
      "execution faults have a durable bounded budget and async broadcast failure never replays a message",
      async () => {
        const current = await prepare();
        await service(true, true).processDue();
        const [intent] = await actions(current.evaluation.id);
        await pg.exec(
          "alter table chat_message add constraint reject_exhausted_reminder check (id <> '" +
            intent.id +
            "'::uuid) not valid",
        );
        try {
          for (let attempt = 1; attempt <= 3; attempt++) {
            await service().processDue();
            const [saved] = await actions(current.evaluation.id);
            assert.equal(saved.attempts, attempt);
            assert.equal(saved.status, attempt === 3 ? "failed" : "pending");
            if (attempt < 3)
              await db
                .update(schema.proactiveAction)
                .set({ nextAttemptAt: new Date(0) })
                .where(eq(schema.proactiveAction.id, intent.id));
          }
        } finally {
          await pg.exec("alter table chat_message drop constraint reject_exhausted_reminder");
        }
        assert.equal(
          (await db.select().from(schema.chatMessage).where(eq(schema.chatMessage.id, intent.id))).length,
          0,
        );
        const fresh = await prepare();
        let calls = 0;
        const dispatcher = createProactiveDispatchService({
          repo,
          enabled: () => true,
          onPublished: async () => {
            calls++;
            throw new Error("notification unavailable");
          },
        });
        await dispatcher.processDue();
        await dispatcher.processDue();
        assert.equal((await actions(fresh.evaluation.id))[0].status, "succeeded");
        assert.equal(calls, 1);
      },
    );

    await t.test("active assessment enqueue failure never falls back to native Nudge", async () => {
      await db.delete(schema.triggerOccurrence);
      const { conv } = await prepare();
      const trigger = createTriggerRepository(db);
      const lease = await trigger.claimDue(Date.now() + 600_000, 90_000);
      assert.ok(lease);
      let native = 0;
      const handler = createNudgeTriggerHandler({
        db,
        assessmentMode: "active",
        observer: {
          enqueue: async () => {
            throw new Error("storage unavailable");
          },
        },
        policy: {
          evaluate: async () => {
            native++;
            return { kind: "ignore", reason: "unused" };
          },
        },
      });
      await assert.rejects(
        handler.dispatch({ occurrence: lease.occurrence, token: lease.token, signal: new AbortController().signal }),
      );
      assert.equal(native, 0);
      assert.equal(lease.occurrence.event.scopeId, conv.id);
    });
    await t.test("checkpoint recovery follows persisted ownership across active/observe switches", async () => {
      await db.delete(schema.triggerOccurrence);
      await prepare();
      const triggers = createTriggerRepository(db);
      const lease = await triggers.claimDue(Date.now() + 600_000, 90_000);
      assert.ok(lease);
      let native = 0;
      const policy = {
        evaluate: async () => {
          native++;
          return { kind: "ignore" as const, reason: "unused" };
        },
      };
      const observer = { enqueue: async () => "enqueued" as const };
      const observe = createNudgeTriggerHandler({ db, assessmentMode: "observe", policy, observer });
      for (const checkpoint of [
        { version: 1, decision: { kind: "ignore", reason: "active_assessment_owns_event" } },
        { version: 2, kind: "assessment", mode: "active", outcome: "enqueued" },
      ]) {
        await triggers.saveCheckpoint(lease.occurrence.id, lease.token, checkpoint);
        await observe.dispatch({
          occurrence: { ...lease.occurrence, checkpoint },
          token: lease.token,
          signal: new AbortController().signal,
        });
      }
      assert.equal(native, 0);
      const checkpoint = {
        version: 1,
        nudgeAgentId: nudge,
        observedAt: Date.now(),
        consecutive: 1,
        decision: { kind: "ignore", reason: "old_native" },
      };
      const active = createNudgeTriggerHandler({ db, assessmentMode: "active", policy, observer });
      await active.dispatch({
        occurrence: { ...lease.occurrence, checkpoint },
        token: lease.token,
        signal: new AbortController().signal,
      });
      const [saved] = await db
        .select()
        .from(schema.triggerOccurrence)
        .where(eq(schema.triggerOccurrence.id, lease.occurrence.id));
      assert.deepEqual(saved.checkpoint, { version: 2, kind: "skipped", reason: "mode_changed_native_cancelled" });
      assert.equal(native, 0);
      await triggers.complete(lease.occurrence.id, lease.token);
    });
    await t.test("removing the bound Nudge agent cancels queued publication", async () => {
      const { evaluation } = await prepare();
      await service(true, true).processDue();
      const [intent] = await actions(evaluation.id);
      assert.equal(intent.status, "pending");
      await db.delete(schema.agent).where(eq(schema.agent.id, nudge));
      await service().processDue();
      assert.equal((await actions(evaluation.id))[0].status, "cancelled");
      assert.equal((await db.select().from(schema.chatMessage).where(eq(schema.chatMessage.id, intent.id))).length, 0);
    });
  } finally {
    await pg.close();
  }
});
