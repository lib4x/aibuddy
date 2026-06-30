/**
 * dropTools — minimal Map-free fallback.
 *
 * Hard invariants (post Stage B — S_{n-5} protection removed, no in-memory state):
 *   1. ≤ trigger already → no drop.
 *   2. over trigger → drop oldest-first until ≤ trigger.
 *   3. no protection — under enough pressure even the newest tool is droppable.
 */

import { describe, expect, it } from "vitest";

import { dropTools } from "../../tool/drop";
import type { CompactionDeps } from "../../types";

function createDeps(): CompactionDeps {
  return {
    taskId: "test-task",
    storage: { read: async () => null, write: async () => {} },
    toolDataStore: {
      write: async (toolCallId) => `mock-store://${toolCallId}`,
      read: async () => null,
    },
    createModel: () => {
      throw new Error("should not be called");
    },
    contextWindow: 100_000,
    compactionModel: { id: "test-model", contextWindow: 200_000 },
    logger: {
      debug() {},
      info() {},
      warn() {},
      error() {},
      child() {
        return this;
      },
    },
  };
}

/** Build an assistant message with N tool parts, each ~`dataSize` chars. */
function assistantWithTools(toolCount: number, dataSize: number) {
  const parts = [];
  for (let i = 0; i < toolCount; i++) {
    parts.push({
      type: "tool-test_tool",
      toolCallId: `tc_${i}`,
      toolName: "test_tool",
      state: "output-available",
      input: { data: "x".repeat(dataSize) },
      output: "y".repeat(dataSize),
    });
  }
  return { id: "asst_1", role: "assistant" as const, parts };
}

describe("dropTools — minimal Map-free fallback", () => {
  it("already ≤ trigger → no drop", async () => {
    const messages = [assistantWithTools(2, 1_000)] as never;
    const { droppedCount } = await dropTools(messages, createDeps(), 5_000, 30_000);
    expect(droppedCount).toBe(0);
  });

  it("over trigger → drops oldest-first until ≤ trigger", async () => {
    const messages = [assistantWithTools(8, 20_000)] as never;
    const { droppedCount, droppedToolCallIds, tokensAfter } = await dropTools(messages, createDeps(), 40_000, 30_000);

    expect(droppedCount).toBeGreaterThan(0);
    expect(tokensAfter).toBeLessThan(40_000);
    // oldest dropped first
    expect(droppedToolCallIds[0]).toBe("tc_0");
  });

  it("no protection — extreme pressure drops even the newest tool", async () => {
    const messages = [assistantWithTools(4, 50_000)] as never;
    const { droppedToolCallIds } = await dropTools(messages, createDeps(), 80_000, 1_000);
    // No S_{n-5} guard: the last tool is droppable too.
    expect(droppedToolCallIds).toContain("tc_3");
  });
});
