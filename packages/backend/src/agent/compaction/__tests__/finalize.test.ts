/**
 * Turn 末压缩收尾(`finalizeTurnCompaction`)—— 单一动作:据末步真实 usage 写跨 turn 真实锚
 * (snapshotRepo)。覆盖锚写入 + 两条隔离/缺参降级 no-op。
 */

import type { LanguageModelUsage } from "ai";
import { describe, expect, it } from "vitest";

import type { SnapshotRepository } from "../../../repositories/compaction-repository";
import { finalizeTurnCompaction } from "../finalize";
import { ANCHOR_KEY, type SnapshotEntry } from "../snapshot-store";
import type { CompactionDeps } from "../types";

const usage = (inputTokens: number, outputTokens: number): LanguageModelUsage =>
  ({ inputTokens, outputTokens }) as LanguageModelUsage;

/** Map-backed snapshot repo to inspect what finalize persists. */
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

describe("finalizeTurnCompaction — cross-turn anchor", () => {
  it("persists the cross-turn anchor from finalUsage (prevRealTokens = input + output)", async () => {
    const repo = fakeSnapshotRepo();
    await finalizeTurnCompaction({
      ctx: { assistantId: "a1", finalUsage: usage(100_000, 20_000) },
      deps: createDeps(),
      repos: { snapshotRepo: repo },
    });
    expect(repo.rows.get(ANCHOR_KEY)).toEqual({ kind: "anchor", prevRealTokens: 120_000 });
  });

  it("without finalUsage is a no-op (does not throw)", async () => {
    await expect(
      finalizeTurnCompaction({
        ctx: { assistantId: "a1" },
        deps: createDeps(),
        repos: {},
      }),
    ).resolves.toBeUndefined();
  });

  it("without snapshotRepo (isolated paths) is a no-op (does not throw)", async () => {
    await expect(
      finalizeTurnCompaction({
        ctx: { assistantId: "a1", finalUsage: usage(100_000, 20_000) },
        deps: createDeps(),
        repos: {},
      }),
    ).resolves.toBeUndefined();
  });
});
