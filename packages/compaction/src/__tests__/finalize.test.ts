/**
 * 写跨 turn 真实锚(`saveTurnAnchor`)—— 单一动作:据末步真实 usage 写跨 turn 真实锚
 * (snapshotRepo)。覆盖锚写入 + 两条隔离/缺参降级 no-op。
 */

import type { LanguageModelUsage } from "ai";
import { describe, expect, it } from "vitest";

import type { SnapshotRepository } from "../compaction-repository";
import type { CompactionDeps } from "../contracts";
import { saveTurnAnchor } from "../engine";
import { ANCHOR_KEY, type SnapshotEntry } from "../snapshot/snapshot-store";

const usage = (inputTokens: number, outputTokens: number): LanguageModelUsage =>
  ({ inputTokens, outputTokens }) as LanguageModelUsage;

/** Map-backed snapshot repo to inspect what finalize persists. */
function fakeSnapshotRepo(): SnapshotRepository & { rows: Map<string, SnapshotEntry> } {
  const rows = new Map<string, SnapshotEntry>();
  return {
    rows,
    list: async () => [...rows].map(([key, entry]) => ({ key, entry })),
    put: async (_taskId, key, entry) => void rows.set(key, entry),
    putMany: async (_taskId, writes) => {
      for (const { key, entry } of writes) rows.set(key, entry);
    },
  };
}

function createDeps(overrides: Partial<CompactionDeps> = {}): CompactionDeps {
  return {
    taskId: "t-finalize",
    storage: { write: async () => {} },
    compactionModel: {} as never,
    contextWindow: 200_000,
    toolHooks: { getCompactors: () => ({}), getNormalizers: () => ({}) },
    ...overrides,
  };
}

describe("saveTurnAnchor — cross-turn anchor", () => {
  it("persists the cross-turn anchor from finalUsage (prevRealTokens = input + output)", async () => {
    const repo = fakeSnapshotRepo();
    await saveTurnAnchor({
      ctx: { assistantId: "a1", finalUsage: usage(100_000, 20_000) },
      deps: createDeps(),
      repos: { snapshotRepo: repo },
    });
    expect(repo.rows.get(ANCHOR_KEY)).toEqual({ kind: "anchor", prevRealTokens: 120_000 });
  });

  it("without finalUsage is a no-op (does not throw)", async () => {
    await expect(
      saveTurnAnchor({
        ctx: { assistantId: "a1" },
        deps: createDeps(),
        repos: {},
      }),
    ).resolves.toBeUndefined();
  });

  it("without snapshotRepo (isolated paths) is a no-op (does not throw)", async () => {
    await expect(
      saveTurnAnchor({
        ctx: { assistantId: "a1", finalUsage: usage(100_000, 20_000) },
        deps: createDeps(),
        repos: {},
      }),
    ).resolves.toBeUndefined();
  });
});
