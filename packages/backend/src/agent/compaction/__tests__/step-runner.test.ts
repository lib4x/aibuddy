/**
 * compactStep (via createStepRunner.apply) — the in-loop orchestration that wraps the
 * shared `evictToBudget`. Covers the parts NOT exercised by evict-budget.test:
 *   - Phase 0 fast path (under trigger → raw, no conversion).
 *   - exhausted → escalate to the main loop as ContextLengthError.
 *   - reducible → swap/drop and return the re-projected messages, no throw.
 *   - apply() error policy: ContextLengthError propagates; any other error degrades to raw.
 *
 * Budget is driven purely by deps: with instructionsTokens/toolsTokens = 0,
 *   trigger = max(0, contextWindow − OUTPUT_RESERVED(8000) − buffer(5×8000=40000))
 *           = max(0, contextWindow − 48000).
 * So contextWindow 1_000_000 → trigger ~952k (fast path); 10_000 → trigger 0 (irreducible);
 * 58_000 → trigger 10_000 (reducible).
 */

import type { ModelMessage } from "ai";
import { describe, expect, it } from "vitest";

import { ContextLengthError } from "../../errors";
import { createStepRunner } from "../step-runner";
import type { ToolCompactor } from "../tool-compactor";
import type { ToolPart } from "../tool/build-part";
import type { CompactionDeps } from "../types";
import { estimateTokens } from "../utils/messages";

function createDeps(contextWindow: number): CompactionDeps {
  return {
    taskId: "test-task",
    storage: { read: async () => null, write: async () => {} },
    toolDataStore: { write: async (id) => `mock://${id}`, read: async () => null },
    createModel: () => {
      throw new Error("step compaction must not call the LLM");
    },
    contextWindow,
    compactionModel: { id: "test-model", contextWindow: 200_000 },
    instructionsTokens: 0,
    toolsTokens: 0,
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

function fakeCompactor(stored: Record<string, ToolPart> = {}, throwOnFind = false): ToolCompactor {
  return {
    compact: async () => null,
    findCompactedPart: async (id: string) => {
      if (throwOnFind) throw new Error("boom");
      return stored[id] ?? null;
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

/** ModelMessage conversation: user + assistant tool-calls + tool-results (output ~dataChars each). */
function toolConversation(toolCount: number, dataChars: number): ModelMessage[] {
  const calls: unknown[] = [];
  const results: unknown[] = [];
  for (let i = 0; i < toolCount; i++) {
    calls.push({ type: "tool-call", toolCallId: `tc_${i}`, toolName: "test_tool", input: { q: i } });
    results.push({
      type: "tool-result",
      toolCallId: `tc_${i}`,
      toolName: "test_tool",
      output: { type: "json", value: { data: variedText(`o${i}`, dataChars) } },
    });
  }
  return [
    { role: "user", content: "do the thing" },
    { role: "assistant", content: calls },
    { role: "tool", content: results },
  ] as unknown as ModelMessage[];
}

describe("compactStep (createStepRunner.apply)", () => {
  it("Phase 0 fast path: under trigger → returns the same input unchanged", async () => {
    const input = [
      { role: "user", content: "hi" },
      { role: "assistant", content: "ok" },
    ] as ModelMessage[];
    const runner = createStepRunner(createDeps(1_000_000), fakeCompactor());
    const res = await runner.apply(input);
    expect(res.messages).toBe(input);
  });

  it("exhausted (tiny window, nothing droppable) → throws ContextLengthError", async () => {
    const input = [{ role: "user", content: variedText("x", 120_000) }] as ModelMessage[];
    const runner = createStepRunner(createDeps(10_000), fakeCompactor());
    await expect(runner.apply(input)).rejects.toBeInstanceOf(ContextLengthError);
  });

  it("over trigger + stored compactions → reduces and returns re-projected messages, no throw", async () => {
    const stored: Record<string, ToolPart> = {};
    for (let i = 0; i < 8; i++) stored[`tc_${i}`] = compactedPart(`tc_${i}`);
    const input = toolConversation(8, 10_000);
    const before = estimateTokens(input);
    const runner = createStepRunner(createDeps(58_000), fakeCompactor(stored));

    const res = await runner.apply(input);
    expect(estimateTokens(res.messages)).toBeLessThan(before);
  });

  it("apply() degrades a non-ContextLengthError to raw input", async () => {
    const input = toolConversation(8, 10_000);
    const runner = createStepRunner(createDeps(10_000), fakeCompactor({}, /* throwOnFind */ true));
    const res = await runner.apply(input);
    expect(res.messages).toBe(input);
  });
});
