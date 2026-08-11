/**
 * schedule-fire — createScheduleFireHandler critical paths.
 *
 * Covers:
 *   - missing schedule → cancels stale scheduler entry
 *   - disabled schedule → cancels + no markRun
 *   - quota fails → markRun(skipped_quota), no runAction call
 *   - happy path → markRun(running, taskId, keep) + drainPromise → updateRun(success, reset)
 *   - drain fails → updateRun(failed, increment, errorMessage)
 *   - runAction throws (dispatch fails) → markRun(failed, errorMessage, increment)
 *   - failureCount crosses threshold → auto-disable + scheduler.cancel
 */

import { describe, expect, it, vi } from "vitest";

import type { Schedule } from "@aibuddy/common";

import type { Scheduler } from "../../infra/scheduler";
import type { MarkRunData, ScheduleRepository, UpdateRunData } from "../../repositories/schedule-repository";
import { createScheduleFireHandler } from "../schedule/schedule-fire";

function makeSchedule(overrides: Partial<Schedule> = {}): Schedule {
  return {
    id: "sched-1",
    userId: "user-1",
    projectId: null,
    name: "test",
    kind: "new_task",
    prompt: "hello",
    modelSlug: null,
    modelProvider: null,
    planningMode: null,
    cronExpr: "0 9 * * *",
    cronPreset: "daily",
    cronPresetData: { time: "09:00" },
    timezone: "UTC",
    enabled: true,
    nextRunAt: Date.now() + 86_400_000,
    lastRunAt: null,
    lastStatus: null,
    lastTaskId: null,
    lastError: null,
    failureCount: 0,
    createdAt: 0,
    updatedAt: 0,
    ...overrides,
  };
}

interface MockState {
  byId: Map<string, Schedule>;
  markRunCalls: Array<{ id: string; data: MarkRunData; runId: string }>;
  updateRunCalls: Array<{ runId: string; data: UpdateRunData }>;
  updateCalls: Array<{ id: string; patch: Record<string, unknown> }>;
  cancelCalls: string[];
}

function makeRepo(state: MockState): ScheduleRepository {
  return {
    async listRuns() {
      return [];
    },
    async findRunningRuns() {
      return [];
    },
    async countContinuations() {
      return 0;
    },
    async list() {
      return [...state.byId.values()];
    },
    async get(_userId, id) {
      return state.byId.get(id) ?? null;
    },
    async findById(id) {
      return state.byId.get(id) ?? null;
    },
    async findEnabled() {
      return [...state.byId.values()].filter((s) => s.enabled);
    },
    async findDue() {
      return [];
    },
    async create() {
      throw new Error("not used");
    },
    async update(id, patch) {
      state.updateCalls.push({ id, patch: patch as Record<string, unknown> });
      const cur = state.byId.get(id);
      if (!cur) throw new Error(`no schedule ${id}`);
      const next: Schedule = {
        ...cur,
        enabled: patch.enabled ?? cur.enabled,
        runsRemaining: patch.runsRemaining !== undefined ? patch.runsRemaining : cur.runsRemaining,
        // simplified — not all fields cloned
      };
      state.byId.set(id, next);
      return next;
    },
    async remove(id) {
      state.byId.delete(id);
    },
    async markRun(id, data) {
      const runId = `run-${state.markRunCalls.length + 1}`;
      state.markRunCalls.push({ id, data, runId });
      const cur = state.byId.get(id);
      if (!cur) return { runId };
      const next: Schedule = {
        ...cur,
        lastStatus: data.status,
        lastTaskId: data.taskId,
        lastError: data.errorMessage,
        lastRunAt: data.ranAt,
        nextRunAt: data.nextRunAt,
        failureCount:
          data.failureDelta === "reset"
            ? 0
            : data.failureDelta === "increment"
              ? cur.failureCount + 1
              : cur.failureCount,
      };
      state.byId.set(id, next);
      return { runId };
    },
    async updateRun(runId, data) {
      state.updateRunCalls.push({ runId, data });
    },
  };
}

function makeScheduler(state: MockState): Scheduler {
  return {
    async start() {},
    async upsert() {},
    async cancel(id) {
      state.cancelCalls.push(id);
    },
    async stop() {},
  };
}

function makeState(initial: Schedule[] = []): MockState {
  return {
    byId: new Map(initial.map((s) => [s.id, s])),
    markRunCalls: [],
    updateRunCalls: [],
    updateCalls: [],
    cancelCalls: [],
  };
}

describe("createScheduleFireHandler", () => {
  it("missing schedule: cancels scheduler, no markRun", async () => {
    const state = makeState();
    const fire = createScheduleFireHandler({
      repo: makeRepo(state),
      scheduler: makeScheduler(state),
      runAction: vi.fn(),
    });

    await fire("sched-missing");

    expect(state.cancelCalls).toEqual(["sched-missing"]);
    expect(state.markRunCalls).toHaveLength(0);
  });

  it("disabled schedule: cancels + audits skipped_disabled + no runAction", async () => {
    const state = makeState([makeSchedule({ enabled: false })]);
    const runAction = vi.fn();
    const fire = createScheduleFireHandler({
      repo: makeRepo(state),
      scheduler: makeScheduler(state),
      runAction,
    });

    await fire("sched-1");

    expect(state.cancelCalls).toEqual(["sched-1"]);
    expect(state.markRunCalls).toHaveLength(1);
    expect(state.markRunCalls[0].data).toMatchObject({
      status: "skipped_disabled",
      taskId: null,
      failureDelta: "keep",
      errorMessage: null,
    });
    expect(runAction).not.toHaveBeenCalled();
  });

  it("quota fails: markRun(skipped_quota, keep), runAction not called", async () => {
    const state = makeState([makeSchedule()]);
    const runAction = vi.fn();
    const fire = createScheduleFireHandler({
      repo: makeRepo(state),
      scheduler: makeScheduler(state),
      runAction,
      hasQuota: async () => false,
    });

    await fire("sched-1");

    expect(runAction).not.toHaveBeenCalled();
    expect(state.markRunCalls).toHaveLength(1);
    expect(state.markRunCalls[0].data.status).toBe("skipped_quota");
    expect(state.markRunCalls[0].data.failureDelta).toBe("keep");
    expect(state.markRunCalls[0].data.errorMessage).toBeNull();
  });

  it("happy path: runAction → markRun(running, keep) without drain", async () => {
    const state = makeState([makeSchedule({ failureCount: 3 })]);
    const runAction = vi.fn().mockResolvedValue({ taskId: "task-77" });
    const fire = createScheduleFireHandler({
      repo: makeRepo(state),
      scheduler: makeScheduler(state),
      runAction,
    });

    await fire("sched-1");

    expect(runAction).toHaveBeenCalledOnce();
    const call = runAction.mock.calls[0][0];
    expect(call).toMatchObject({
      userId: "user-1",
      prompt: "hello",
      scheduleId: "sched-1",
      scheduleName: "test",
    });

    // Dispatch records `running` with failureDelta="keep" — actual outcome is
    // resolved later via updateRun when drainPromise settles.
    expect(state.markRunCalls).toHaveLength(1);
    expect(state.markRunCalls[0].data).toMatchObject({
      status: "running",
      taskId: "task-77",
      failureDelta: "keep",
      errorMessage: null,
    });
    // No drainPromise → no terminal updateRun.
    expect(state.updateRunCalls).toHaveLength(0);
  });

  it("drain succeeds: updateRun(success, reset) called after fire returns", async () => {
    const state = makeState([makeSchedule({ failureCount: 2 })]);
    const drainPromise = Promise.resolve();
    const runAction = vi.fn().mockResolvedValue({ taskId: "task-77", drainPromise });
    const fire = createScheduleFireHandler({
      repo: makeRepo(state),
      scheduler: makeScheduler(state),
      runAction,
    });

    await fire("sched-1");
    // Yield to drain's .then chain.
    await new Promise((r) => setTimeout(r, 0));

    expect(state.markRunCalls).toHaveLength(1);
    expect(state.markRunCalls[0].data.status).toBe("running");
    expect(state.updateRunCalls).toHaveLength(1);
    expect(state.updateRunCalls[0]).toMatchObject({
      runId: state.markRunCalls[0].runId,
      data: { status: "success", failureDelta: "reset", errorMessage: null },
    });
  });

  it("drain rejects: updateRun(failed, increment, errorMessage)", async () => {
    const state = makeState([makeSchedule()]);
    const drainPromise = Promise.reject(new Error("stream broken"));
    // Prevent unhandled-rejection noise — we hand this promise to fireHandler.
    drainPromise.catch(() => {});
    const runAction = vi.fn().mockResolvedValue({ taskId: "task-99", drainPromise });
    const fire = createScheduleFireHandler({
      repo: makeRepo(state),
      scheduler: makeScheduler(state),
      runAction,
    });

    await fire("sched-1");
    await new Promise((r) => setTimeout(r, 0));

    expect(state.updateRunCalls).toHaveLength(1);
    expect(state.updateRunCalls[0].data).toMatchObject({
      status: "failed",
      failureDelta: "increment",
      errorMessage: "stream broken",
    });
  });

  it("runAction throws: markRun(failed, increment, errorMessage)", async () => {
    const state = makeState([makeSchedule()]);
    const runAction = vi.fn().mockRejectedValue(new Error("LLM provider down"));
    const fire = createScheduleFireHandler({
      repo: makeRepo(state),
      scheduler: makeScheduler(state),
      runAction,
    });

    await fire("sched-1");

    expect(state.markRunCalls).toHaveLength(1);
    expect(state.markRunCalls[0].data).toMatchObject({
      status: "failed",
      taskId: null,
      failureDelta: "increment",
      errorMessage: "LLM provider down",
    });
  });

  it("auto-disable when failureCount + 1 >= threshold", async () => {
    const state = makeState([makeSchedule({ failureCount: 4 })]);
    const runAction = vi.fn().mockRejectedValue(new Error("boom"));
    const fire = createScheduleFireHandler({
      repo: makeRepo(state),
      scheduler: makeScheduler(state),
      runAction,
      failureThreshold: 5,
    });

    await fire("sched-1");

    expect(state.updateCalls).toEqual([{ id: "sched-1", patch: { enabled: false } }]);
    expect(state.cancelCalls).toEqual(["sched-1"]);
  });

  it("does NOT auto-disable below threshold", async () => {
    const state = makeState([makeSchedule({ failureCount: 1 })]);
    const runAction = vi.fn().mockRejectedValue(new Error("transient"));
    const fire = createScheduleFireHandler({
      repo: makeRepo(state),
      scheduler: makeScheduler(state),
      runAction,
      failureThreshold: 5,
    });

    await fire("sched-1");

    expect(state.updateCalls).toEqual([]);
    expect(state.cancelCalls).toEqual([]);
  });

  it("per-row failureThreshold overrides global default", async () => {
    // Schedule wants tighter limit (2 failures) than the global default (5).
    const state = makeState([makeSchedule({ failureCount: 1, failureThreshold: 2 })]);
    const runAction = vi.fn().mockRejectedValue(new Error("nope"));
    const fire = createScheduleFireHandler({
      repo: makeRepo(state),
      scheduler: makeScheduler(state),
      runAction,
      failureThreshold: 5, // global default that should NOT apply
    });

    await fire("sched-1");

    // Disabled because newCount(2) >= row.failureThreshold(2)
    expect(state.updateCalls).toEqual([{ id: "sched-1", patch: { enabled: false } }]);
    expect(state.cancelCalls).toEqual(["sched-1"]);
  });

  it("continuation kind: passes parentTaskId in runAction", async () => {
    const state = makeState([makeSchedule({ kind: "continuation", parentTaskId: "parent-task-9" })]);
    const runAction = vi.fn().mockResolvedValue({ taskId: "parent-task-9" });
    const fire = createScheduleFireHandler({
      repo: makeRepo(state),
      scheduler: makeScheduler(state),
      runAction,
    });

    await fire("sched-1");

    expect(runAction).toHaveBeenCalledOnce();
    const call = runAction.mock.calls[0][0];
    expect(call.kind).toBe("continuation");
    expect(call.parentTaskId).toBe("parent-task-9");
  });

  it("runsRemaining: one-shot decrements to 0 and auto-disables", async () => {
    const state = makeState([makeSchedule({ runsRemaining: 1 })]);
    const runAction = vi.fn().mockResolvedValue({ taskId: "t-1" });
    const fire = createScheduleFireHandler({
      repo: makeRepo(state),
      scheduler: makeScheduler(state),
      runAction,
    });

    await fire("sched-1");

    const disableUpdate = state.updateCalls.find((u) => u.patch.enabled === false);
    expect(disableUpdate).toBeTruthy();
    expect(disableUpdate?.patch.runsRemaining).toBe(0);
    expect(state.cancelCalls).toContain("sched-1");
  });

  it("runsRemaining: multi-run schedule decrements without disabling", async () => {
    const state = makeState([makeSchedule({ runsRemaining: 3 })]);
    const runAction = vi.fn().mockResolvedValue({ taskId: "t-1" });
    const fire = createScheduleFireHandler({
      repo: makeRepo(state),
      scheduler: makeScheduler(state),
      runAction,
    });

    await fire("sched-1");

    expect(state.updateCalls.find((u) => u.patch.runsRemaining === 2)).toBeTruthy();
    expect(state.updateCalls.find((u) => u.patch.enabled === false)).toBeUndefined();
    expect(state.cancelCalls).not.toContain("sched-1");
  });

  it("runsRemaining: failed run does NOT decrement", async () => {
    const state = makeState([makeSchedule({ runsRemaining: 5 })]);
    const runAction = vi.fn().mockRejectedValue(new Error("boom"));
    const fire = createScheduleFireHandler({
      repo: makeRepo(state),
      scheduler: makeScheduler(state),
      runAction,
      failureThreshold: 100,
    });

    await fire("sched-1");

    expect(state.updateCalls.find((u) => "runsRemaining" in u.patch)).toBeUndefined();
  });

  it("truncates very long error messages to 500 chars", async () => {
    const state = makeState([makeSchedule()]);
    const longMsg = "x".repeat(2000);
    const runAction = vi.fn().mockRejectedValue(new Error(longMsg));
    const fire = createScheduleFireHandler({
      repo: makeRepo(state),
      scheduler: makeScheduler(state),
      runAction,
    });

    await fire("sched-1");

    const recorded = state.markRunCalls[0].data.errorMessage;
    expect(recorded).toBeTruthy();
    expect(recorded!.length).toBeLessThanOrEqual(501); // 500 + "…"
    expect(recorded!.endsWith("…")).toBe(true);
  });
});
