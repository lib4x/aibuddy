import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";

import type { TaskEvidenceCriterion } from "@aibuddy/common";
import { taskEvidenceReviewOutputSchema } from "@aibuddy/common";

import type { Database } from "../db";
import * as schema from "../db/schemas";
import {
  createTaskEvaluationEvidenceRepository,
  type EvaluationSourceData,
} from "../repositories/task-evaluation-evidence-repository";
import {
  createTaskRunEvaluationRepository,
  type TaskRunReviewWrite,
} from "../repositories/task-run-evaluation-repository";
import {
  buildEvaluationSnapshot,
  createTaskEvaluationEvidenceService,
  validateEvidenceReview,
} from "../services/task-evaluation-evidence-service";

const source = (): EvaluationSourceData => ({
  task: { id: "t", isActive: false, lastFinishReason: "completed" },
  messages: [
    {
      id: "u",
      role: "user",
      parts: [{ type: "text", text: "Produce a report with verified totals." }],
      sequenceNumber: 1,
      feedback: null,
    },
    {
      id: "a",
      role: "assistant",
      parts: [
        { type: "text", text: "The report is complete." },
        { type: "tool-check", state: "output-available", output: { success: true, total: 5 } },
        { type: "tool-write", state: "output-error", errorText: "Write failed" },
        { type: "tool-copy", state: "output-available", output: { success: false, error: "No file" } },
      ],
      sequenceNumber: 2,
      feedback: "down",
    },
  ],
  failures: [{ id: "s", messageId: "a", stepIndex: 2, finishReason: "error" }],
  deliveries: [{ id: "d", summary: "report", paths: ["/report.csv"] }],
  artifacts: [{ id: "f", path: "/report.csv", size: 40, lastDeliveryId: "d" }],
  omitted: false,
});
const criterion = (): TaskEvidenceCriterion => ({
  id: "C1",
  requirementId: "message:u",
  requirementQuote: "verified totals",
  condition: "Totals are verified",
  status: "unknown",
  evidenceIds: ["tool:a:1"],
  failureIds: ["step:s"],
  rationale: "Inspect totals",
  nextAction: "Recalculate report totals",
  verification: "Compare totals against source rows",
});

test("snapshot links original requirements, tool evidence, deliveries and independent failure signals", () => {
  const snapshot = buildEvaluationSnapshot(source());
  assert.equal(snapshot.items.find((s) => s.id === "message:u")?.kind, "requirement");
  assert.equal(snapshot.items.find((s) => s.id === "tool:a:1")?.kind, "tool-result");
  for (const id of ["tool:a:2", "tool:a:3", "feedback:a", "step:s"])
    assert.equal(snapshot.items.find((s) => s.id === id)?.kind, "failure");
  assert.equal(snapshot.items.find((s) => s.id === "artifact:f")?.kind, "artifact");
  assert.equal(snapshot.snapshotId, buildEvaluationSnapshot(source()).snapshotId);
  const changed = source();
  changed.messages[0].parts = [{ type: "text", text: "Revised requirement" }];
  assert.notEqual(snapshot.snapshotId, buildEvaluationSnapshot(changed).snapshotId);
});

test("bounded excerpts flag truncation and hash edits outside the visible excerpt", () => {
  const input = source();
  input.messages[0].parts = [{ type: "text", text: "x".repeat(9000) }];
  const first = buildEvaluationSnapshot(input);
  assert.equal(first.items[0].truncated, true);
  input.messages[0].parts = [{ type: "text", text: "x".repeat(8999) + "y" }];
  const second = buildEvaluationSnapshot(input);
  assert.equal(first.items[0].text, second.items[0].text);
  assert.notEqual(first.snapshotId, second.snapshotId);
});

test("review rejects invented quotes, foreign evidence, duplicate conditions and wrong failure types", () => {
  const snapshot = buildEvaluationSnapshot(source());
  assert.throws(() => validateEvidenceReview(snapshot, [{ ...criterion(), requirementQuote: "invented" }]), /quote/);
  assert.throws(() => validateEvidenceReview(snapshot, [{ ...criterion(), requirementId: "message:a" }]), /quote/);
  assert.throws(() => validateEvidenceReview(snapshot, [{ ...criterion(), evidenceIds: ["other-task"] }]), /reference/);
  assert.throws(() => validateEvidenceReview(snapshot, [criterion(), criterion()]), /Duplicate/);
  assert.throws(
    () => validateEvidenceReview(snapshot, [{ ...criterion(), failureIds: ["artifact:f"] }]),
    /failure reference/,
  );
});

test("assistant claims, file registration and delivery summaries cannot establish acceptance", () => {
  const input = source();
  (input.messages[1].parts as object[]).push({
    type: "tool-complete",
    state: "output-available",
    output: { taskId: "t" },
  });
  const snapshot = buildEvaluationSnapshot(input);
  assert.equal(snapshot.items.find((item) => item.id === "tool:a:4")?.kind, "delivery");
  const review = validateEvidenceReview(snapshot, [
    {
      ...criterion(),
      status: "met",
      evidenceIds: ["message:a", "artifact:f", "delivery:d", "tool:a:4"],
      nextAction: "",
    },
  ]);
  assert.equal(review.criteria[0].status, "unknown");
  assert.equal(review.criteria[0].nextAction, criterion().verification);
  assert.equal(validateEvidenceReview(snapshot, [{ ...criterion(), status: "met" }]).criteria[0].status, "met");
  snapshot.items.find((s) => s.id === "tool:a:1")!.truncated = true;
  assert.equal(validateEvidenceReview(snapshot, [{ ...criterion(), status: "met" }]).criteria[0].status, "unknown");
});

test("unresolved conditions require actionable repair and verification, not fabricated default scores", () => {
  assert.throws(
    () => validateEvidenceReview(buildEvaluationSnapshot(source()), [{ ...criterion(), nextAction: "" }]),
    /repair action/,
  );
  assert.equal(
    taskEvidenceReviewOutputSchema.safeParse({ criteria: [{ ...criterion(), status: "pass" }] }).success,
    false,
  );
});

test("missing tasks fail explicitly rather than returning an empty successful review", async () => {
  await assert.rejects(
    createTaskEvaluationEvidenceService({ findSources: async () => null }).getSnapshot("missing"),
    /not found/,
  );
});

test("evidence repository isolates task/owner sources and migration stores the linked snapshot", async () => {
  const pg = new PGlite();
  try {
    const journal = JSON.parse(readFileSync(new URL("../../drizzle/meta/_journal.json", import.meta.url), "utf8")) as {
      entries: { tag: string }[];
    };
    for (const entry of journal.entries)
      await pg.exec(readFileSync(new URL(`../../drizzle/${entry.tag}.sql`, import.meta.url), "utf8"));
    const db = drizzle(pg, { schema }) as unknown as Database;
    await db.insert(schema.user).values([
      { id: "owner", email: "owner@test.local", name: "Owner" },
      { id: "other", email: "other@test.local", name: "Other" },
    ]);
    const [task] = await db.insert(schema.task).values({ userId: "owner", isActive: false }).returning();
    const [other] = await db.insert(schema.task).values({ userId: "other", isActive: false }).returning();
    await db.insert(schema.taskMessage).values([
      { taskId: task.id, role: "user", parts: [{ type: "text", text: "Original request" }], sequenceNumber: 1 },
      { taskId: other.id, role: "user", parts: [{ type: "text", text: "Private other task" }], sequenceNumber: 1 },
    ]);
    await db.insert(schema.delivery).values([
      { userId: "owner", hostId: task.id, summary: "Correct delivery", paths: [] },
      { userId: "other", hostId: task.id, summary: "Wrong owner", paths: [] },
    ]);
    const repo = createTaskEvaluationEvidenceRepository(db);
    const actual = await repo.findSources(task.id);
    assert.equal(actual?.messages.length, 1);
    assert.deepEqual(
      actual?.deliveries.map((d) => d.summary),
      ["Correct delivery"],
    );
    const snapshot = buildEvaluationSnapshot(actual!);
    await db
      .insert(schema.taskRunEval)
      .values({ taskId: task.id, status: "done", evidenceReview: { snapshot, criteria: [] } });
    const [stored] = await db.select().from(schema.taskRunEval);
    assert.equal(stored.evidenceReview?.snapshot.snapshotId, snapshot.snapshotId);
    const reviewRepo = createTaskRunEvaluationRepository(db);
    assert.equal(await reviewRepo.tryClaim(task.id, "rubric"), true);
    assert.equal(await reviewRepo.tryClaim(task.id, "rubric"), false);
    const write: TaskRunReviewWrite = {
      modelId: "rubric",
      turnModelId: "turn-model",
      rubric: { instruction: 3, factuality: 3, completeness: 3, efficiency: 3, safety: 3 },
      judgeScore: 3,
      milestones: [],
      health: [],
      costByPhase: [],
      findings: [],
      evidenceReview: { snapshot, criteria: [] },
      turns: [
        {
          messageId: "assistant",
          turnIndex: 1,
          kind: "new-task",
          verdict: "partial",
          note: null,
          milestoneLabel: null,
          intervention: null,
          userPrompt: "Original request",
          at: 1,
        },
      ],
    };
    await reviewRepo.saveReview(task.id, write);
    assert.equal((await db.select().from(schema.taskTurnEval))[0].modelId, "turn-model");
    assert.equal((await db.select().from(schema.taskRunEval))[0].modelId, "rubric");
    await assert.rejects(reviewRepo.saveReview(task.id, { ...write, turns: [write.turns[0], write.turns[0]] }));
    assert.equal(
      (await db.select().from(schema.taskTurnEval)).length,
      1,
      "failed replacement must retain the previous turn evidence",
    );
  } finally {
    await pg.close();
  }
});

test("active task sources remain inspectable but cannot be submitted for review", async () => {
  const input = source();
  input.task.isActive = true;
  const service = createTaskEvaluationEvidenceService({ findSources: async () => input });
  assert.equal((await service.getSnapshot("t")).isActive, true);
  await assert.rejects(service.getReviewSnapshot("t"), /inactive task/);
  input.task.isActive = false;
  assert.equal((await service.getReviewSnapshot("t")).isActive, false);
});
