/**
 * Turn 末压缩收尾(`finalizeTurnCompaction`)—— 按 `deps.compactionEngine` 分派:
 *   - part → 写跨 turn 真实锚(snapshotRepo)
 *   - turn(默认)→ enqueue rolling summarization job(无 compactionRepo → 优雅 no-op)
 * 覆盖两条分支 + 两条隔离降级 no-op。
 */

import type { LanguageModelUsage } from "ai";
import { describe, expect, it, vi } from "vitest";

import { finalizeTurnCompaction } from "../finalize";
import type { CompactionDeps } from "../types";
import { ANCHOR_KEY, type SnapshotEntry, type SnapshotRepository } from "../v3/snapshot-store";

const usage = (inputTokens: number, outputTokens: number): LanguageModelUsage =>
  ({ inputTokens, outputTokens }) as LanguageModelUsage;

/** Map-backed snapshot repo to inspect what the part branch persists. */
function fakeSnapshotRepo(): SnapshotRepository & { rows: Map<string, SnapshotEntry> } {
  const rows = new Map<string, SnapshotEntry>();
  return {
    rows,
    list: async () => [...rows].map(([key, entry]) => ({ key, entry })),
    put: async (_taskId, key, entry) => void rows.set(key, entry),
  };
}

function createDeps(overrides: Partial<CompactionDeps> = {}): CompactionDeps {
  return {
    taskId: "t-finalize",
    storage: { read: async () => null, write: async () => {} },
    toolDataStore: { write: async (id: string) => `mock://${id}`, read: async () => null },
    createModel: () => {
      throw new Error("finalize must not call the model");
    },
    contextWindow: 200_000,
    compactionModel: { id: "test-model", contextWindow: 200_000 },
    ...overrides,
  };
}

describe("finalizeTurnCompaction — part (v3) anchor", () => {
  it("persists the cross-turn anchor from finalUsage (prevRealTokens = input + output)", async () => {
    const repo = fakeSnapshotRepo();
    await finalizeTurnCompaction({
      deps: createDeps({ compactionEngine: "part" }),
      repos: { snapshotRepo: repo },
      ctx: { assistantId: "a1", jobQueue: { enqueue: () => {} } as never, finalUsage: usage(100_000, 20_000) },
    });
    expect(repo.rows.get(ANCHOR_KEY)).toEqual({ kind: "anchor", prevRealTokens: 120_000 });
  });

  it("without finalUsage is a no-op (does not throw)", async () => {
    await expect(
      finalizeTurnCompaction({
        deps: createDeps({ compactionEngine: "part" }),
        repos: {},
        ctx: { assistantId: "a1", jobQueue: { enqueue: () => {} } as never },
      }),
    ).resolves.toBeUndefined();
  });
});

describe("finalizeTurnCompaction — turn (rolling) enqueue", () => {
  it("enqueues the summarize job with payload + deterministic jobId", async () => {
    const enqueue = vi.fn();
    await finalizeTurnCompaction({
      deps: createDeps({ userId: "u1", useUserKey: true }),
      repos: { compactionRepo: {} as never, compactionJobRepo: {} as never },
      ctx: { assistantId: "a9", jobQueue: { enqueue } as never },
    });
    expect(enqueue).toHaveBeenCalledTimes(1);
    const [name, payload, , opts] = enqueue.mock.calls[0];
    expect(name).toBe("compaction.summarize");
    expect(payload).toMatchObject({
      taskId: "t-finalize",
      userId: "u1",
      useUserKey: true,
      assistantId: "a9",
      engine: "turn",
    });
    expect(opts).toEqual({ jobId: "compaction:t-finalize:a9" });
  });

  it("no compactionRepo → no-op (isolated paths: subagent / chat / benchmark)", async () => {
    const enqueue = vi.fn();
    await finalizeTurnCompaction({
      deps: createDeps(),
      repos: {},
      ctx: { assistantId: "a1", jobQueue: { enqueue } as never },
    });
    expect(enqueue).not.toHaveBeenCalled();
  });
});
