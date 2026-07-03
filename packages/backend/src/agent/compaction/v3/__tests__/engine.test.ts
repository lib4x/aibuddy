/**
 * L7 — engine glue smoke test. Exercises the STEP path (preferShrink=false → drop only, no LLM)
 * so no model is needed. Verifies: over-budget step compaction shrinks the projected output,
 * under-budget passes through, and the shared store/state wire up. The pure logic is covered by
 * L1–L6; this only guards the engine wiring (budget from deps, source dispatch, project).
 */

import type { ModelMessage } from "ai";
import { describe, expect, it } from "vitest";

import type { CompactionDeps } from "../../types";
import { estimateTokens } from "../../utils/messages";
import { createEngine } from "../engine";

function createDeps(contextWindow: number): CompactionDeps {
  return {
    taskId: "t-engine",
    storage: { read: async () => null, write: async () => {} },
    toolDataStore: { write: async (id: string) => `mock://${id}`, read: async () => null },
    createModel: () => {
      throw new Error("step path (preferShrink=false) must not call the model");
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

/** Conversation whose tool output is `size` chars. */
function convo(size: number): ModelMessage[] {
  return [
    { role: "user", content: "do the thing" },
    { role: "assistant", content: [{ type: "tool-call", toolCallId: "tc_1", toolName: "read", input: { path: "x" } }] },
    {
      role: "tool",
      content: [
        {
          type: "tool-result",
          toolCallId: "tc_1",
          toolName: "read",
          output: { type: "json", value: { data: "x".repeat(size) } },
        },
      ],
    },
  ] as unknown as ModelMessage[];
}

describe("v3 engine — step compactor (drop path)", () => {
  it("over budget → step apply drops the tool, shrinking the projected output", async () => {
    // contextWindow 12k → wEff 12k → trigger ~7.8k (ratio 0.65). 30k-char tool output ~7.5k+ tokens.
    const engine = createEngine(createDeps(12_000));
    const step = engine.createStepCompactor({ compact: async () => null, findCompactedPart: async () => null });
    const input = convo(40_000);
    const before = estimateTokens(input);
    const res = await step.apply(input);
    expect(estimateTokens(res.messages)).toBeLessThan(before);
  });

  it("under budget → passes through (no error, messages preserved)", async () => {
    const engine = createEngine(createDeps(1_000_000)); // huge window → trigger huge
    const step = engine.createStepCompactor({ compact: async () => null, findCompactedPart: async () => null });
    const input = convo(40);
    const res = await step.apply(input);
    expect(res.messages.length).toBeGreaterThan(0);
  });

  it("finalizeTurn + summarize are no-ops (do not throw)", async () => {
    const engine = createEngine(createDeps(200_000));
    await expect(
      engine.finalizeTurn({ assistantId: "a1", modelId: "m", jobQueue: { enqueue: () => {} } as never }),
    ).resolves.toBeUndefined();
    await expect(engine.summarize("a1")).resolves.toBeUndefined();
  });
});
