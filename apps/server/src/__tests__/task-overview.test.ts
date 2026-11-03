import assert from "node:assert/strict";
import { test } from "node:test";

import type { TaskService } from "@aibuddy/core";

import type { TaskActivityRepository } from "../repositories/task-activity-repository";
import { createTaskOverviewService } from "../services/task-overview-service";

const activity: TaskActivityRepository = {
  start: async () => "unused",
  heartbeat: async () => {},
  hasFreshExecution: async () => false,
  finish: async () => {},
  interrupt: async () => {},
  get: async () => ({ intervals: [], latestResult: null, rating: null, timingPartial: false }),
  saveRating: async () => true,
  clearRating: async () => {},
};

test("task overview authorizes before reading the credit ledger", async () => {
  let queried = false;
  const denied = new Error("Task not found");
  const service = createTaskOverviewService(
    {
      get: async () => {
        throw denied;
      },
    },
    {
      getCredits: async () => {
        queried = true;
        return { consumed: 999, transactionCount: 1 };
      },
    },
    activity,
  );
  await assert.rejects(service.getCredits("other-user", "private-task"), (error) => error === denied);
  assert.equal(queried, false);
});

test("task overview returns recorded debits without recomputing model costs", async () => {
  const get: TaskService["get"] = async (userId, taskId) => ({
    id: taskId,
    userId,
    title: null,
    messageCount: 2,
    isActive: true,
    isPinned: false,
    createdAt: 0,
    updatedAt: 0,
  });
  const service = createTaskOverviewService(
    { get },
    {
      getCredits: async (userId, taskId) => {
        assert.equal(userId, "owner");
        assert.equal(taskId, "task-1");
        return { consumed: 474, transactionCount: 3 };
      },
    },
    activity,
  );
  assert.deepEqual(await service.getCredits("owner", "task-1"), { consumed: 474, transactionCount: 3, isActive: true });
});

test("ledger failures remain errors instead of becoming zero consumption", async () => {
  const failure = new Error("ledger unavailable");
  const service = createTaskOverviewService(
    {
      get: async () => ({
        id: "t",
        userId: "u",
        title: null,
        messageCount: 0,
        isActive: false,
        isPinned: false,
        createdAt: 0,
        updatedAt: 0,
      }),
    },
    {
      getCredits: async () => {
        throw failure;
      },
    },
    activity,
  );
  await assert.rejects(service.getCredits("u", "t"), (error) => error === failure);
});
