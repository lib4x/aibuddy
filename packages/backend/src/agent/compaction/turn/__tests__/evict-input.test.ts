/**
 * evictTurnForSummary — bound the summarization input to a token budget.
 *
 * Invariants:
 *   1. fits budget → no-op (same turn, reduced:false).
 *   2. over budget, no stored compaction → Leg 2 drops oldest tool outputs to budget.
 *   3. over budget, stored compaction present → Leg 1 swaps semantic-compacted forms
 *      (no drop needed).
 *   4. the user message is never touched.
 */

import { describe, expect, it } from "vitest";

import type { ToolCompactionRepository } from "../../../../repositories/tool-compaction-repository";
import type { CompactionDeps, Turn } from "../../types";
import { evictTurnForSummary } from "../evict-input";

function createDeps(toolCompactionRepo?: ToolCompactionRepository): CompactionDeps {
  return {
    taskId: "test-task",
    storage: { read: async () => null, write: async () => {} },
    toolDataStore: {
      write: async (toolCallId) => `mock-store://${toolCallId}`,
      read: async () => null,
    },
    createModel: () => {
      throw new Error("should not be called — reduction never invokes the LLM");
    },
    contextWindow: 100_000,
    compactionModel: { id: "test-model", contextWindow: 200_000 },
    toolCompactionRepo,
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

/**
 * VARIED filler of ~`approxChars`, mirroring real tool outputs. (The token count is now an
 * O(n) char heuristic, so a repeated-char run no longer blows up the way js-tiktoken did —
 * but varied text keeps the fixture realistic.)
 */
function variedText(label: string, approxChars: number): string {
  let s = "";
  let n = 0;
  while (s.length < approxChars) s += `${label} line ${n++}: lorem ipsum dolor sit amet consectetur adipiscing; `;
  return s;
}

/** Build an assistant message with N tool parts, each output ~`dataChars` (≥ the 18K collect floor when large). */
function assistantWithTools(toolCount: number, dataChars: number) {
  const parts = [];
  for (let i = 0; i < toolCount; i++) {
    parts.push({
      type: "tool-test_tool",
      toolCallId: `tc_${i}`,
      toolName: "test_tool",
      state: "output-available",
      input: { query: `query ${i}` },
      output: variedText(`out${i}`, dataChars),
    });
  }
  // Final answer text — the summary-relevant tail; must survive reduction.
  parts.push({ type: "text", text: "final answer: done" });
  return { id: "asst_1", role: "assistant" as const, parts };
}

function makeTurn(assistant: ReturnType<typeof assistantWithTools>): Turn {
  const user = { id: "user_1", role: "user" as const, parts: [{ type: "text", text: "do the thing" }] };
  return { user, assistant } as never;
}

/** A small semantic-compacted form, distinguishable from the drop placeholder (`_dropped`). */
function compactedFind(): ToolCompactionRepository {
  return {
    put: async () => {},
    find: async (_taskId, toolCallId) => ({
      toolCallId,
      toolName: "test_tool",
      payload: {
        type: "tool-test_tool",
        toolCallId,
        toolName: "test_tool",
        state: "output-available",
        input: { _summary: "compacted-in" },
        output: { _compacted: true, _summary: "compacted-out" },
      },
      rawTokenCount: null,
      compactedTokenCount: null,
      offloadRef: null,
    }),
  };
}

function toolOutputs(turn: Turn): Record<string, unknown>[] {
  return (turn.assistant.parts as { type: string; output?: unknown }[])
    .filter((p) => p.type.startsWith("tool-"))
    .map((p) => p.output as Record<string, unknown>);
}

describe("evictTurnForSummary", () => {
  it("fits budget → no-op, returns the same turn", async () => {
    const turn = makeTurn(assistantWithTools(2, 500));
    const res = await evictTurnForSummary(createDeps(), turn, 50_000);

    expect(res.reduced).toBe(false);
    expect(res.turn).toBe(turn);
    expect(res.tokensAfter).toBe(res.tokensBefore);
  });

  it("over budget, no stored compaction → Leg 2 drops oldest tool outputs to budget", async () => {
    const turn = makeTurn(assistantWithTools(8, 20_000));
    const res = await evictTurnForSummary(createDeps(/* no repo */), turn, 10_000);

    expect(res.reduced).toBe(true);
    expect(res.tokensAfter).toBeLessThan(res.tokensBefore);
    expect(res.tokensAfter).toBeLessThanOrEqual(10_000);

    const outputs = toolOutputs(res.turn);
    // oldest tool dropped (placeholder marker), final text preserved.
    expect(outputs[0]).toMatchObject({ _dropped: true });
    const lastPart = res.turn.assistant.parts[res.turn.assistant.parts.length - 1] as { type: string; text?: string };
    expect(lastPart).toMatchObject({ type: "text", text: "final answer: done" });
  });

  it("over budget, stored compaction present → Leg 1 swaps, no drop", async () => {
    const turn = makeTurn(assistantWithTools(8, 20_000));
    const res = await evictTurnForSummary(createDeps(compactedFind()), turn, 10_000);

    expect(res.reduced).toBe(true);
    expect(res.tokensAfter).toBeLessThanOrEqual(10_000);

    const outputs = toolOutputs(res.turn);
    // oldest tool was swapped for its semantic-compacted form, NOT dropped.
    expect(outputs[0]).toMatchObject({ _compacted: true });
    expect(outputs.every((o) => o._dropped !== true)).toBe(true);
  });

  it("never touches the user message", async () => {
    const turn = makeTurn(assistantWithTools(8, 20_000));
    const res = await evictTurnForSummary(createDeps(), turn, 10_000);
    expect(res.turn.user).toBe(turn.user);
  });
});
