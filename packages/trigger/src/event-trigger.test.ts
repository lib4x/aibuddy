import { describe, expect, it, vi } from "vitest";

import type { TriggerOccurrence } from "@aibuddy/common";

import { matchesEventTrigger } from "./event-matcher";
import type { EventTriggerRepository, TriggerLease } from "./event-trigger-repository";
import { createEventTriggerService } from "./event-trigger-service";

const occurrence: TriggerOccurrence = {
  id: "run-1",
  triggerId: "test",
  handler: "test",
  dueAt: 0,
  attempts: 1,
  checkpoint: null,
  event: {
    id: "event-1",
    type: "document.indexed",
    version: 1,
    scopeId: "owner",
    subjectId: "doc-1",
    occurredAt: 0,
    data: { status: "ready", count: 2 },
  },
};

function repository(attempts = 1): EventTriggerRepository {
  const lease: TriggerLease = { occurrence: { ...occurrence, attempts }, token: "token-1" };
  return {
    claimDue: vi.fn().mockResolvedValueOnce(lease).mockResolvedValue(null),
    renew: vi.fn().mockResolvedValue(true),
    complete: vi.fn(),
    fail: vi.fn(),
  };
}

describe("event delivery", () => {
  it("matches event versions and exact typed filters, including missing vs null", () => {
    const rule = {
      id: "t",
      eventType: "document.indexed",
      eventVersion: 1,
      handler: "h",
      delayMs: 0,
      equals: { status: "ready", count: 2 },
    };
    expect(matchesEventTrigger(rule, occurrence.event)).toBe(true);
    expect(matchesEventTrigger({ ...rule, eventVersion: 2 }, occurrence.event)).toBe(false);
    expect(matchesEventTrigger({ ...rule, equals: { count: "2" } }, occurrence.event)).toBe(false);
    expect(matchesEventTrigger({ ...rule, equals: { absent: null } }, occurrence.event)).toBe(false);
  });

  it("completes only after durable handler work resolves", async () => {
    const repo = repository();
    const dispatch = vi.fn(async () => {
      expect(repo.complete).not.toHaveBeenCalled();
    });
    await createEventTriggerService({ repo, dispatcher: { dispatch } }).processDue();
    expect(dispatch).toHaveBeenCalledOnce();
    expect(repo.complete).toHaveBeenCalledWith("run-1", "token-1");
    expect(repo.fail).not.toHaveBeenCalled();
  });

  it("retries failures but stops at the attempt limit", async () => {
    for (const attempts of [1, 3, 4]) {
      const repo = repository(attempts);
      const dispatch = vi.fn().mockRejectedValue(new Error("evaluation unavailable"));
      await createEventTriggerService({ repo, dispatcher: { dispatch } }).processDue();
      expect(repo.complete).not.toHaveBeenCalled();
      expect(repo.fail).toHaveBeenCalledWith(
        "run-1",
        "token-1",
        expect.any(String),
        attempts < 3 ? expect.any(Number) : null,
      );
      expect(dispatch).toHaveBeenCalledTimes(attempts > 3 ? 0 : 1);
    }
  });

  it("aborts a handler when its lease is lost and does not complete it", async () => {
    vi.useFakeTimers();
    try {
      const repo = repository();
      vi.mocked(repo.renew).mockResolvedValue(false);
      const dispatch = vi.fn(
        ({ signal }: { signal: AbortSignal }) =>
          new Promise<void>((_, reject) => {
            signal.addEventListener("abort", () => reject(new Error("lease lost")), { once: true });
          }),
      );
      const work = createEventTriggerService({ repo, dispatcher: { dispatch } }, { leaseMs: 90 }).processDue();
      await vi.advanceTimersByTimeAsync(35);
      await work;
      expect(repo.complete).not.toHaveBeenCalled();
      expect(repo.fail).toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not claim new work after shutdown", async () => {
    const controller = new AbortController();
    controller.abort();
    const repo = repository();
    await createEventTriggerService({ repo, dispatcher: { dispatch: vi.fn() } }).processDue(controller.signal);
    expect(repo.claimDue).not.toHaveBeenCalled();
  });
});
