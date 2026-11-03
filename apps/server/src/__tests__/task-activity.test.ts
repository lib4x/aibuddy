import assert from "node:assert/strict";
import { test } from "node:test";

import { taskRatingSchema, type TaskDetail } from "@aibuddy/common";

import type { TaskActivityRepository } from "../repositories/task-activity-repository";
import { computeExecutionTime } from "../services/task-execution-time";
import { createTaskOverviewService } from "../services/task-overview-service";

const interval = (start: number, end: number | null, heartbeat = start) => ({
  startedAt: new Date(start),
  endedAt: end === null ? null : new Date(end),
  heartbeatAt: new Date(heartbeat),
});
test("execution time excludes waiting between resumes", () => {
  assert.deepEqual(computeExecutionTime([interval(1000, 5000), interval(20000, 25000)], 30000, false), {
    durationMs: 9000,
    isExecuting: false,
  });
});
test("parallel and overlapping work counts only wall-clock time", () => {
  assert.equal(
    computeExecutionTime([interval(1000, 8000), interval(2000, 4000), interval(7000, 10000)], 12000, false).durationMs,
    9000,
  );
});
test("live execution advances while heartbeat is fresh", () => {
  assert.deepEqual(computeExecutionTime([interval(1000, null, 2000)], 5000, true), {
    durationMs: 4000,
    isExecuting: true,
  });
});
test("crashed or waiting execution stops at its last confirmed heartbeat", () => {
  assert.deepEqual(computeExecutionTime([interval(1000, null, 2000)], 100000, true), {
    durationMs: 1000,
    isExecuting: false,
  });
  assert.deepEqual(computeExecutionTime([interval(1000, null, 2000)], 5000, false), {
    durationMs: 1000,
    isExecuting: false,
  });
});
test("legacy missing time is unknown rather than zero", () => {
  assert.deepEqual(computeExecutionTime([], 5000, false), { durationMs: null, isExecuting: false });
});
test("clock skew never yields negative or future execution time", () => {
  assert.equal(computeExecutionTime([interval(5000, 4000)], 6000, false).durationMs, 0);
  assert.equal(computeExecutionTime([interval(1000, 8000)], 5000, false).durationMs, 4000);
});
const executionId = "11111111-1111-4111-8111-111111111111";
test("rating validates scores, reasons, provenance and bounded feedback", () => {
  for (const score of [0, 6, 1.5])
    assert.equal(taskRatingSchema.safeParse({ executionId, messageId: executionId, score }).success, false);
  assert.equal(taskRatingSchema.safeParse({ executionId: "bad", messageId: executionId, score: 5 }).success, false);
  assert.equal(
    taskRatingSchema.safeParse({
      executionId,
      messageId: executionId,
      score: 5,
      allowTaskDataUsage: false,
      reasons: ["unknown"],
    }).success,
    false,
  );
  assert.equal(
    taskRatingSchema.safeParse({ executionId, messageId: executionId, score: 5, comment: "x".repeat(2001) }).success,
    false,
  );
  assert.deepEqual(
    taskRatingSchema.parse({
      executionId,
      messageId: executionId,
      score: 4,
      allowTaskDataUsage: false,
      reasons: ["slow", "slow"],
      comment: " ok ",
    }),
    {
      executionId,
      messageId: executionId,
      score: 4,
      allowTaskDataUsage: false,
      reasons: ["slow"],
      comment: "ok",
    },
  );
});
function repository(overrides: Partial<TaskActivityRepository> = {}): TaskActivityRepository {
  return {
    start: async () => executionId,
    heartbeat: async () => {},
    hasFreshExecution: async () => false,
    finish: async () => {},
    interrupt: async () => {},
    get: async () => ({ intervals: [], latestResult: null, rating: null, timingPartial: false }),
    saveRating: async () => true,
    clearRating: async () => {},
    ...overrides,
  };
}
const host: TaskDetail = {
  id: "task",
  userId: "owner",
  title: null,
  isActive: false,
  isPinned: false,
  messageCount: 2,
  createdAt: 0,
  updatedAt: 0,
  lastFinishReason: "completed",
};
const credits = { getCredits: async () => ({ consumed: 474, transactionCount: 2 }) };
test("overview, rating and clearing all authorize before repository access", async () => {
  const denied = new Error("not owner");
  let accessed = false;
  const service = createTaskOverviewService(
    {
      get: async () => {
        throw denied;
      },
    },
    credits,
    repository({
      get: async () => {
        accessed = true;
        throw new Error();
      },
      saveRating: async () => {
        accessed = true;
        return true;
      },
      clearRating: async () => {
        accessed = true;
      },
    }),
  );
  for (const action of [
    () => service.get("other", "task"),
    () =>
      service.saveRating("other", "task", {
        executionId,
        messageId: executionId,
        score: 5,
        allowTaskDataUsage: false,
        reasons: [],
        comment: "",
      }),
    () => service.clearRating("other", "task"),
  ])
    await assert.rejects(action, (error) => error === denied);
  assert.equal(accessed, false);
});
test("stale or running rating conflicts are surfaced instead of reporting success", async () => {
  const service = createTaskOverviewService(
    { get: async () => host },
    credits,
    repository({ saveRating: async () => false }),
  );
  await assert.rejects(
    service.saveRating("owner", "task", {
      executionId,
      messageId: executionId,
      score: 5,
      allowTaskDataUsage: false,
      reasons: [],
      comment: "",
    }),
    (error: unknown) => error instanceof Error && error.message.includes("changed"),
  );
});
test("completed execution is rateable and old feedback keeps its original provenance", async () => {
  const oldId = "22222222-2222-4222-8222-222222222222";
  const rating = {
    messageId: oldId,
    executionId: oldId,
    score: 2,
    allowTaskDataUsage: false,
    reasons: [],
    comment: "old result",
    ratedExecutionEndedAt: 1000,
    updatedAt: 2000,
  };
  const service = createTaskOverviewService(
    { get: async () => host },
    credits,
    repository({
      get: async () => ({
        latestResult: { id: executionId, completedAt: 5000, finishReason: "stop" },
        intervals: [{ id: executionId, messageId: executionId, ...interval(3000, 5000), endReason: "completed" }],
        rating,
        timingPartial: true,
      }),
    }),
  );
  const result = await service.get("owner", "task");
  assert.equal(result.canRate, true);
  assert.equal(result.latestCompletedExecutionId, executionId);
  assert.equal(result.rating?.executionId, oldId);
  assert.equal(result.executionDurationMs, 2000);
  assert.equal(result.timingPartial, true);
});
test("task rating remains available for running, failed and empty tasks", async () => {
  for (const task of [{ ...host, isActive: true }, { ...host, lastFinishReason: "failed" as const }, host]) {
    const service = createTaskOverviewService({ get: async () => task }, credits, repository());
    assert.equal((await service.get("owner", "task")).canRate, true);
  }
});

test("historical completed results can be rated without a timing interval", async () => {
  for (const finishReason of ["completed", null] as const) {
    const service = createTaskOverviewService(
      { get: async () => ({ ...host, lastFinishReason: finishReason }) },
      credits,
      repository({
        get: async () => ({
          intervals: [],
          latestResult: { id: executionId, completedAt: 5000, finishReason: "stop" },
          rating: null,
          timingPartial: true,
        }),
      }),
    );
    const overview = await service.get("owner", "task");
    assert.equal(overview.canRate, true);
    assert.equal(overview.latestCompletedMessageId, executionId);
    assert.equal(overview.latestCompletedExecutionId, null);
    assert.equal(overview.executionDurationMs, null);
  }
  assert.equal(taskRatingSchema.parse({ messageId: executionId, score: 5 }).executionId, null);
});
test("failed results can also receive user feedback", async () => {
  const service = createTaskOverviewService(
    { get: async () => ({ ...host, lastFinishReason: null }) },
    credits,
    repository({
      get: async () => ({
        intervals: [],
        latestResult: { id: executionId, completedAt: 5000, finishReason: "error" },
        rating: null,
        timingPartial: true,
      }),
    }),
  );
  assert.equal((await service.get("owner", "task")).canRate, true);
});

test("task-level feedback does not require result or timing data; data consent is explicit", () => {
  const input = taskRatingSchema.parse({ score: 3 });
  assert.equal(input.messageId, null);
  assert.equal(input.executionId, null);
  assert.equal(input.allowTaskDataUsage, false);
  assert.equal(taskRatingSchema.parse({ score: 3, allowTaskDataUsage: true }).allowTaskDataUsage, true);
});
