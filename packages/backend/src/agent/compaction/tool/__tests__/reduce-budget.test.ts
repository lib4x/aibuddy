/**
 * reduceToBudget — shared two-leg "compress to a token budget" mechanism.
 *
 * Invariants:
 *   1. fits redline → no-op (exhausted false, no swap/drop, same ref).
 *   2. swapTarget < redline, stored compactions present → Leg 1 swaps toward swapTarget, no drop.
 *   3. over redline, no stored compaction → Leg 2 drops oldest tools.
 *   4. nothing reducible (a huge text part) → exhausted true, never throws.
 *   5. a tool below the DROP floor but with a stored form → Leg 1 still swaps it
 *      (collectAllToolPartRefs has no size floor — the regression-avoidance fix).
 */

import type { UIMessage } from "ai";
import { describe, expect, it } from "vitest";

import type { ToolCompactor } from "../tool-compactor";
import type { CompactionDeps } from "../../types";
import type { ToolPart } from "../build-part";
import { reduceToBudget } from "../reduce-budget";

function createDeps(): CompactionDeps {
  return {
    taskId: "test-task",
    storage: { read: async () => null, write: async () => {} },
    toolDataStore: { write: async (id) => `mock://${id}`, read: async () => null },
    createModel: () => {
      throw new Error("must not be called");
    },
    contextWindow: 100_000,
    compactionModel: { id: "test-model", contextWindow: 200_000 },
  };
}

function fakeCompactor(stored: Record<string, ToolPart> = {}): ToolCompactor {
  return {
    compact: async () => null,
    findCompactedPart: async (id: string) => {
      const payload = stored[id];
      return payload
        ? {
            toolCallId: id,
            toolName: "test_tool",
            payload,
            rawTokens: null,
            compactedTokens: null,
            offloadRef: null,
            method: null,
          }
        : null;
    },
  };
}

function variedText(label: string, approxChars: number): string {
  let s = "";
  let n = 0;
  while (s.length < approxChars) s += `${label} line ${n++}: lorem ipsum dolor sit amet; `;
  return s;
}

function compactedPart(toolCallId: string): ToolPart {
  return {
    type: "tool-test_tool",
    toolCallId,
    toolName: "test_tool",
    state: "output-available",
    input: { _summary: "compacted-in" },
    output: { _compacted: true },
  } as unknown as ToolPart;
}

/** Assistant message: N tool parts (output ~dataChars each) + a final text part. */
function assistantWithTools(toolCount: number, dataChars: number): UIMessage {
  const parts: unknown[] = [];
  for (let i = 0; i < toolCount; i++) {
    parts.push({
      type: "tool-test_tool",
      toolCallId: `tc_${i}`,
      toolName: "test_tool",
      state: "output-available",
      input: { query: `q${i}` },
      output: variedText(`out${i}`, dataChars),
    });
  }
  parts.push({ type: "text", text: "final answer" });
  return { id: "asst_1", role: "assistant", parts } as unknown as UIMessage;
}

function toolOutputs(messages: UIMessage[]): Record<string, unknown>[] {
  return (messages[0].parts as { type: string; output?: unknown }[])
    .filter((p) => p.type.startsWith("tool-"))
    .map((p) => p.output as Record<string, unknown>);
}

describe("reduceToBudget", () => {
  it("fits redline → no-op", async () => {
    const msgs = [assistantWithTools(2, 400)];
    const res = await reduceToBudget(msgs, {
      swapTarget: 100_000,
      redline: 100_000,
      toolCompactor: fakeCompactor(),
      deps: createDeps(),
    });
    expect(res.exhausted).toBe(false);
    expect(res.swappedCount).toBe(0);
    expect(res.droppedCount).toBe(0);
    expect(res.messages).toBe(msgs);
  });

  it("swapTarget < redline, stored compactions present → Leg 1 swaps, no drop", async () => {
    const msgs = [assistantWithTools(8, 20_000)];
    const stored: Record<string, ToolPart> = {};
    for (let i = 0; i < 8; i++) stored[`tc_${i}`] = compactedPart(`tc_${i}`);
    const res = await reduceToBudget(msgs, {
      swapTarget: 5_000,
      redline: 20_000,
      toolCompactor: fakeCompactor(stored),
      deps: createDeps(),
    });
    expect(res.swappedCount).toBeGreaterThan(0);
    expect(res.droppedCount).toBe(0);
    expect(res.exhausted).toBe(false);
    expect(toolOutputs(res.messages)[0]).toMatchObject({ _compacted: true });
  });

  it("over redline, no stored compaction → Leg 2 drops oldest", async () => {
    const msgs = [assistantWithTools(8, 20_000)];
    const res = await reduceToBudget(msgs, {
      swapTarget: 5_000,
      redline: 5_000,
      toolCompactor: fakeCompactor(),
      deps: createDeps(),
    });
    expect(res.swappedCount).toBe(0);
    expect(res.droppedCount).toBeGreaterThan(0);
    expect(res.exhausted).toBe(false);
    expect(res.tokensAfter).toBeLessThanOrEqual(5_000);
    expect(toolOutputs(res.messages)[0]).toMatchObject({ _dropped: true });
  });

  it("nothing reducible (huge text part) → exhausted, never throws", async () => {
    const msg = { id: "a1", role: "assistant", parts: [{ type: "text", text: variedText("x", 80_000) }] };
    const res = await reduceToBudget([msg as unknown as UIMessage], {
      swapTarget: 1_000,
      redline: 1_000,
      toolCompactor: fakeCompactor(),
      deps: createDeps(),
    });
    expect(res.exhausted).toBe(true);
    expect(res.swappedCount).toBe(0);
    expect(res.droppedCount).toBe(0);
  });

  it("tool below the drop floor but with a stored form → Leg 1 still swaps it", async () => {
    // ~12K chars < TOOL_COMPACT_MIN*4 (18K) drop floor, but has a stored compaction.
    const msgs = [assistantWithTools(1, 12_000)];
    const res = await reduceToBudget(msgs, {
      swapTarget: 1_000,
      redline: 1_000,
      toolCompactor: fakeCompactor({ tc_0: compactedPart("tc_0") }),
      deps: createDeps(),
    });
    expect(res.swappedCount).toBe(1);
    expect(res.droppedCount).toBe(0);
    expect(toolOutputs(res.messages)[0]).toMatchObject({ _compacted: true });
  });
});
