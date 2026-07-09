/**
 * L7 — engine glue smoke test. Exercises the STEP path (allowLlmFloor=false → drop only, no LLM)
 * so no model is needed. Verifies: over-budget step compaction shrinks the projected output,
 * under-budget passes through, and the shared store/state wire up. The pure logic is covered by
 * L1–L6; this only guards the engine wiring (budget from deps, source dispatch, project).
 */

import type { LanguageModelUsage, ModelMessage } from "ai";
import { describe, expect, it } from "vitest";

import type { CompactionDeps } from "../../types";
import { estimateTokens } from "../../utils/messages";
import { createEngine } from "../engine";
import type { SnapshotRepository } from "../snapshot-store";

/** Minimal LanguageModelUsage for the step gate's observed anchor. */
const usage = (inputTokens: number, outputTokens: number): LanguageModelUsage =>
  ({ inputTokens, outputTokens }) as LanguageModelUsage;

function createDeps(contextWindow: number): CompactionDeps {
  return {
    taskId: "t-engine",
    storage: { read: async () => null, write: async () => {} },
    toolDataStore: { write: async (id: string) => `mock://${id}`, read: async () => null },
    createModel: () => {
      throw new Error("step path (allowLlmFloor=false) must not call the model");
    },
    contextWindow,
    compactionModel: { id: "test-model", contextWindow: 200_000 },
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

// v3 computes its own full-prompt-space budget from deps.contextWindow (no policy arg).
describe("v3 engine — step compactor (drop path)", () => {
  it("over budget → step apply drops the tool, shrinking the projected output", async () => {
    // contextWindow 12k → full-space trigger ~7.8k (ratio 0.65). 40k-char tool output ~10k tokens.
    const engine = createEngine(createDeps(12_000), undefined, undefined);
    const step = engine.createStepCompactor();
    const input = convo(40_000);
    // The gate reads the anchor, not raw chars — observe the prior step's real total (~10k, over the
    // ~7.8k trigger) as onStepEnd would before this step's prepareStep.
    step.observeUsage?.(usage(10_000, 0), 0);
    const before = estimateTokens(input);
    const res = await step.apply(input);
    expect(estimateTokens(res.messages)).toBeLessThan(before);
    expect(res.savedTokens).toBeGreaterThan(0);
  });

  it("under budget → passes through (no error, messages preserved)", async () => {
    const engine = createEngine(createDeps(1_000_000), undefined, undefined); // huge window → trigger huge
    const step = engine.createStepCompactor();
    const input = convo(40);
    const res = await step.apply(input);
    expect(res.messages.length).toBeGreaterThan(0);
    expect(res.savedTokens).toBe(0);
  });

  it("over budget + snapshot store write fails → degrades to raw, does not throw (parity with v1)", async () => {
    // A transient durable-store failure during a per-step reduce must NOT abort the turn: the step
    // compactor catches non-ContextLengthError and returns raw, mirroring v1's createStepRunner.
    const failingRepo: SnapshotRepository = {
      list: async () => [],
      put: async () => {
        throw new Error("boom: transient snapshot write failure");
      },
    };
    const engine = createEngine(createDeps(12_000), failingRepo, undefined);
    const step = engine.createStepCompactor();
    const input = convo(40_000);
    step.observeUsage?.(usage(10_000, 0), 0); // over trigger → reduce runs → store.put throws
    const res = await step.apply(input);
    // Degraded to raw: no throw, original messages preserved, nothing counted as saved.
    expect(res.messages.length).toBe(input.length);
    expect(res.savedTokens).toBe(0);
  });
});
