/**
 * L7 — engine glue smoke test. The over-budget cases reduce by drop alone (floor/fold never
 * reached), so no model is needed. Verifies: over-budget step compaction shrinks the projected output,
 * under-budget passes through, and the shared store/state wire up. The pure logic is covered by
 * each layer has its own suite; this only guards the engine wiring (budget from deps, source dispatch, project).
 */

import type { LanguageModelUsage, ModelMessage } from "ai";
import { describe, expect, it } from "vitest";

import type { SnapshotRepository } from "@aibuddy/compaction";
import { toolRegistry } from "../tools";
import { createCompactionEngine } from "@aibuddy/compaction";
import { ANCHOR_KEY } from "@aibuddy/compaction";
import type { CompactionDeps } from "@aibuddy/compaction";
import { estimateTokens } from "@aibuddy/compaction";

/** Minimal LanguageModelUsage for the step gate's observed anchor. */
const usage = (inputTokens: number, outputTokens: number): LanguageModelUsage =>
  ({ inputTokens, outputTokens }) as LanguageModelUsage;

function createDeps(contextWindow: number): CompactionDeps {
  return {
    taskId: "t-engine",
    storage: { write: async () => {} },
    createModel: () => {
      throw new Error("these cases reduce by drop alone; floor must not be reached (no model call)");
    },
    contextWindow,
    compactionModel: { id: "test-model", contextWindow: 200_000 },
    // Inject the real registry as the hook provider — same object the engine used to self-fetch.
    toolHooks: toolRegistry,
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

// the engine computes its own full-prompt-space budget from deps.contextWindow (no policy arg).
// preflight restores the bounded checkpoint (replay: folds old history via the stored summary) + seeds the
// anchor; it does NOT reduce/floor. Every step compacts via the same compactStep — including step0, which does
// any incremental reduce on the bounded M0 (no skip, no preflight reuse).
describe("engine — step compactor", () => {
  it("over budget → drops the tool, shrinking the projected output (step0 owns turn-start compaction)", async () => {
    // contextWindow 12k → wEff = 12k − 8k(reserve) = 4k, trigger = 4k × 0.65 = 2.6k. 40k-char tool output ~10k tokens.
    const engine = await createCompactionEngine(createDeps(12_000), { instructions: "", tools: {} }, "a1");
    const step = engine.createStepCompactor();
    // In the loop step0's anchor is seeded by preflight; in isolation we set it directly. ~10k over the ~2.6k trigger.
    step.observeUsage(usage(10_000, 0), 0);
    const input = convo(40_000);
    const before = estimateTokens(input);
    const res = await step.apply(input, 0, () => {}); // step0 itself compacts now — no skip, no preflight reuse
    expect(estimateTokens(res.messages)).toBeLessThan(before);
    expect(res.savedTokens).toBeGreaterThan(0);
  });

  it("under budget → passes through (no error, messages preserved)", async () => {
    const engine = await createCompactionEngine(createDeps(1_000_000), { instructions: "", tools: {} }, "a1"); // huge window → trigger huge
    const step = engine.createStepCompactor();
    const input = convo(40);
    const res = await step.apply(input, 0, () => {}); // under budget → replay + project only
    expect(res.messages.length).toBeGreaterThan(0);
    expect(res.savedTokens).toBe(0);
  });

  it("over budget + snapshot store write fails → degrades to raw, does not throw", async () => {
    // A transient durable-store failure during a per-step reduce must NOT abort the turn: the step
    // compactor catches non-ContextLengthError and returns raw, returning raw on a transient store-write failure.
    const failingRepo: SnapshotRepository = {
      list: async () => [],
      put: async () => {
        throw new Error("boom: transient snapshot write failure");
      },
    };
    const engine = await createCompactionEngine(createDeps(12_000), { instructions: "", tools: {} }, "a1", {
      snapshotRepo: failingRepo,
    });
    const step = engine.createStepCompactor();
    step.observeUsage(usage(10_000, 0), 0); // over trigger → reduce runs → store.put throws
    const input = convo(40_000);
    const res = await step.apply(input, 0, () => {});
    // Degraded to raw: no throw, original messages preserved, nothing counted as saved.
    expect(res.messages.length).toBe(input.length);
    expect(res.savedTokens).toBe(0);
  });

  it("first step: predictedTokens is seeded from the persisted meta:anchor (cross-turn), not estimated from 0", async () => {
    // Prior turn wrote meta:anchor = 50k real tokens. buildTurnInput (preflight) must restore it so the
    // FIRST step's prediction anchors on last turn's real usage (= prevRealTokens + new-input estimate),
    // instead of char-estimating the whole prefix from scratch. This is exactly what agent-loop reads for
    // the admin "predicted input" — the fix for the big post-clarification first-step error.
    const anchoredRepo: SnapshotRepository = {
      list: async () => [{ key: ANCHOR_KEY, entry: { kind: "anchor", prevRealTokens: 50_000 } }],
      put: async () => {},
    };
    const engine = await createCompactionEngine(createDeps(200_000), { instructions: "", tools: {} }, "a1", {
      snapshotRepo: anchoredRepo,
    });
    await engine.buildTurnInput([]); // preflight seeds the anchor from meta:anchor
    const step = engine.createStepCompactor();
    // Empty history → tailUserTokens increment is 0, so predictedTokens == the restored anchor exactly.
    expect(step.predictedTokens).toBe(50_000);
  });
});
