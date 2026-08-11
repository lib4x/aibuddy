/**
 * schedule-service guardrails — continuation rate limit + total cap.
 *
 * Verifies that `createContinuation` enforces both:
 *   1. Hard total cap (slow-burn loop catcher)
 *   2. Sliding-window rate limit (tight loop catcher)
 *
 * Both raise AppError.validation; the wait_and_resume tool wrapper catches
 * these and surfaces them as structured `{ scheduled: false, reason }` to the agent.
 */

import { describe, expect, it, vi } from "vitest";

import { AppError } from "../../app-error";
import type { Scheduler } from "../../infra/scheduler";
import type { ScheduleRepository } from "../../repositories/schedule-repository";
import { createScheduleService, DEFAULT_CONTINUATION_GUARDRAILS } from "../schedule/schedule-service";

function makeScheduler(): Scheduler {
  return {
    async start() {},
    async upsert() {},
    async cancel() {},
    async stop() {},
  };
}

function makeRepoWithCount(returnedCount: number | ((options?: { sinceMs?: number }) => number)) {
  const repo: Partial<ScheduleRepository> = {
    async countContinuations(_parentTaskId, options) {
      return typeof returnedCount === "function" ? returnedCount(options) : returnedCount;
    },
    async create(data) {
      return {
        id: "sched-new",
        userId: data.userId,
        projectId: data.projectId,
        name: data.name,
        kind: data.kind,
        prompt: data.prompt,
        modelSlug: data.modelSlug,
        modelProvider: data.modelProvider,
        planningMode: data.planningMode,
        parentTaskId: data.parentTaskId,
        runsRemaining: data.runsRemaining,
        cronExpr: data.cronExpr,
        cronPreset: data.cronPreset,
        cronPresetData: data.cronPresetData,
        timezone: data.timezone,
        enabled: data.enabled,
        nextRunAt: data.nextRunAt,
        lastRunAt: null,
        lastStatus: null,
        lastTaskId: null,
        lastError: null,
        failureCount: 0,
        failureThreshold: data.failureThreshold,
        createdAt: 0,
        updatedAt: 0,
      };
    },
  };
  return repo as ScheduleRepository;
}

const sampleContinuationInput = {
  userId: "u1",
  parentTaskId: "task-1",
  delaySeconds: 300,
  prompt: "check status",
  timezone: "UTC",
};

describe("createContinuation guardrails", () => {
  it("succeeds when total < cap and recent < rate limit", async () => {
    const repo = makeRepoWithCount(0);
    const service = createScheduleService(repo, makeScheduler());

    const row = await service.createContinuation(sampleContinuationInput);

    expect(row.kind).toBe("continuation");
    expect(row.parentTaskId).toBe("task-1");
    expect(row.runsRemaining).toBe(1);
  });

  it("rejects with AppError.validation when total cap reached", async () => {
    // First call returns total >= cap. Service short-circuits before checking recent.
    const repo = makeRepoWithCount((options) => (options?.sinceMs == null ? 50 : 0));
    const service = createScheduleService(repo, makeScheduler());

    await expect(service.createContinuation(sampleContinuationInput)).rejects.toBeInstanceOf(AppError);
    await expect(service.createContinuation(sampleContinuationInput)).rejects.toThrow(/cap/i);
  });

  it("rejects when sliding-window rate limit hit", async () => {
    // Total below cap, but recent >= maxInWindow (5).
    const repo = makeRepoWithCount((options) => (options?.sinceMs != null ? 5 : 10));
    const service = createScheduleService(repo, makeScheduler());

    await expect(service.createContinuation(sampleContinuationInput)).rejects.toBeInstanceOf(AppError);
    await expect(service.createContinuation(sampleContinuationInput)).rejects.toThrow(/rate-limit/i);
  });

  it("custom guardrails override defaults", async () => {
    // With totalCap = 2, just 2 existing continuations should reject.
    const repo = makeRepoWithCount((options) => (options?.sinceMs == null ? 2 : 0));
    const service = createScheduleService(repo, makeScheduler(), {
      totalCap: 2,
      rateLimit: { windowMs: 60_000, maxInWindow: 100 },
    });

    await expect(service.createContinuation(sampleContinuationInput)).rejects.toThrow(/cap/i);
  });

  it("DEFAULT_CONTINUATION_GUARDRAILS has reasonable values", () => {
    expect(DEFAULT_CONTINUATION_GUARDRAILS.totalCap).toBeGreaterThanOrEqual(10);
    expect(DEFAULT_CONTINUATION_GUARDRAILS.totalCap).toBeLessThanOrEqual(100);
    expect(DEFAULT_CONTINUATION_GUARDRAILS.rateLimit.maxInWindow).toBeGreaterThanOrEqual(2);
    expect(DEFAULT_CONTINUATION_GUARDRAILS.rateLimit.windowMs).toBeGreaterThanOrEqual(60_000);
  });

  it("queries createdAt-filtered count for rate-limit window", async () => {
    const calls: Array<{ sinceMs?: number }> = [];
    const repo: Partial<ScheduleRepository> = {
      async countContinuations(_parentTaskId, options) {
        calls.push({ sinceMs: options?.sinceMs });
        return 0;
      },
      create: vi.fn().mockResolvedValue({
        id: "x",
        userId: "u1",
        projectId: null,
        name: "t",
        kind: "continuation",
        prompt: "p",
        modelSlug: null,
        modelProvider: null,
        planningMode: null,
        parentTaskId: "task-1",
        runsRemaining: 1,
        cronExpr: "0 0 * * *",
        cronPreset: "custom",
        cronPresetData: null,
        timezone: "UTC",
        enabled: true,
        nextRunAt: 0,
        lastRunAt: null,
        lastStatus: null,
        lastTaskId: null,
        lastError: null,
        failureCount: 0,
        failureThreshold: 1,
        createdAt: 0,
        updatedAt: 0,
      }),
    };
    const service = createScheduleService(repo as ScheduleRepository, makeScheduler());

    await service.createContinuation(sampleContinuationInput);

    // Two calls: one for total (no sinceMs), one for window (with sinceMs)
    expect(calls).toHaveLength(2);
    expect(calls[0].sinceMs).toBeUndefined();
    expect(calls[1].sinceMs).toBeDefined();
    expect(calls[1].sinceMs).toBeGreaterThan(0);
  });
});
