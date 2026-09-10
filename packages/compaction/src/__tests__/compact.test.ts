/**
 * compact assembly: replay → anchor/anti-thrash gate → continue → project. The gate reads the
 * state's decision (real anchor + increment), NOT the replayed char size — so tests seed an anchor to
 * mean "over budget." Fake reduce + in-memory store keep it pure. The core `compact` takes already-
 * reconstructed parts; the two entrypoints (`runPreflight` / `compactStep`) own reconstruction,
 * cross-turn seed, and overflow handling.
 */

import type { ModelMessage } from "ai";
import { describe, expect, it } from "vitest";

import type { AppMessage } from "@aibuddy/common";

import type { BudgetPolicy } from "../budget";
import { compact, compactStep, runPreflight, type CompactContext } from "../compact";
import { createCompactionState, type CompactionState } from "../compaction-state";
import { addressKey, toPartMessages } from "../part-message";
import type { PartReducer, SummaryReducer } from "../reducers";
import {
  ANCHOR_KEY,
  createSnapshotStore,
  summaryKey,
  type PartSnapshot,
  type SnapshotStore,
} from "../snapshot/snapshot-store";

const neverShrink: PartReducer = async () => null;
// Floor is the guaranteed backstop (engine always injects it), so it's required on the ctx. This stub
// DECLINES (summary never smaller → reduce's "not smaller → skip" guard leaves it), so tests that assert
// a no-fold outcome exercise it with the floor PRESENT, mirroring production.
const uselessFloor: SummaryReducer = async () => ({ content: "", reducedTokens: Number.MAX_SAFE_INTEGER });

// Only trigger / stop drive reduce; the rest are along for the BudgetPolicy shape.
const budget: BudgetPolicy = {
  wEff: 1538,
  overhead: { instructionsTokens: 0, toolsTokens: 0 },
  buffer: 500,
  trigger: 1000,
  stop: 500,
};

/** ctx for the core `compact` (reconstruct done by the caller). */
function mkCtx(store: SnapshotStore, state: CompactionState, reduce: PartReducer = neverShrink): CompactContext {
  return {
    store,
    state,
    partReducer: reduce,
    budget,
    assistantId: "a1",
    summaryReducer: uselessFloor,
    normalizers: {},
  };
}

/** A conversation whose single tool output is `size` chars — tune to sit over/under budget. */
function convo(size: number, id = "tc_1"): ModelMessage[] {
  return [
    { role: "user", content: "do the thing" },
    { role: "assistant", content: [{ type: "tool-call", toolCallId: id, toolName: "read", input: { path: "x" } }] },
    {
      role: "tool",
      content: [
        {
          type: "tool-result",
          toolCallId: id,
          toolName: "read",
          output: { type: "json", value: { data: "x".repeat(size) } },
        },
      ],
    },
  ] as unknown as ModelMessage[];
}

/** Reconstruct model messages into the parts the core `compact` consumes. */
const parts = (messages: ModelMessage[]) => toPartMessages(messages);

describe("compact — gating", () => {
  it("under trigger → replay-only, no reduction, no store writes", async () => {
    const store = createSnapshotStore({ taskId: "t1" });
    const out = await compact(parts(convo(40)), mkCtx(store, createCompactionState()), () => {}); // small
    expect(out.compacted).toBe(false);
    expect(out.overflowed).toBe(false);
    expect([...store.parts().keys()]).toEqual([]);
    expect(out.modelMessages.length).toBeGreaterThan(0);
  });

  it("over trigger → reduce fires; with no reduce form + declining floor, the tool is SKIPPED (not framework-dropped)", async () => {
    const store = createSnapshotStore({ taskId: "t1" });
    const state = createCompactionState();
    state.seedAnchor(5000, 0); // real anchor 5k, over the 1k trigger (the gate reads the anchor, not raw chars)
    const out = await compact(parts(convo(20_000)), mkCtx(store, state), () => {});
    expect(out.compacted).toBe(true); // gate fired
    expect([...store.parts().keys()]).toEqual([]); // no reduce hit + no explicit drop → nothing stored
    expect(out.overflowed).toBe(true); // couldn't reduce → over trigger (an effective fold would fold it; this stub declines)
  });

  it("anti-thrash: state with 2 prior ineffective results → skips continue even when over trigger", async () => {
    const store = createSnapshotStore({ taskId: "t1" });
    const state = createCompactionState();
    state.seedAnchor(5000, 0); // over trigger → the thrash guard (not the threshold) is what gates it off
    state.recordReduction(4990); // reduce from 5000 → 0.2% saved → ineffective #1
    state.recordReduction(4985); // 0.3% saved → ineffective #2 → thrash guard armed
    const out = await compact(parts(convo(20_000)), mkCtx(store, state), () => {});
    expect(out.compacted).toBe(false); // gated off despite being over trigger
    expect([...store.parts().keys()]).toEqual([]);
  });
});

describe("compact — successive over-budget calls both fire (regression)", () => {
  it("a second over-budget compaction over the same state still fires (not stuck after the first)", async () => {
    const store = createSnapshotStore({ taskId: "t1" });
    const state = createCompactionState(); // shared across both calls, like an engine instance
    state.seedAnchor(5000, 0); // real anchor over trigger; stays over across both growths

    const r1 = await compact(parts(convo(20_000, "tc_1")), mkCtx(store, state), () => {});
    expect(r1.compacted).toBe(true);

    // Second over-budget growth (different tool) must still fire — the first (effective) compaction
    // reset the thrash guard, and the seeded anchor keeps the decision over trigger.
    const r2 = await compact(parts(convo(20_000, "tc_2")), mkCtx(store, state), () => {});
    expect(r2.compacted).toBe(true);
  });
});

describe("compact — always attempts the injected reduce", () => {
  it("shrinks via the reducer instead of dropping when reduce returns a form", async () => {
    const store = createSnapshotStore({ taskId: "t1" });
    const reduce: PartReducer = async (pm) => {
      const part = { type: "text", text: "COMPACTED" } as never;
      return { part, snapshot: { kind: "part", method: "llm", part, rawTokens: pm.tokens, reducedTokens: 20 } };
    };
    const state = createCompactionState();
    state.seedAnchor(5000, 0); // over the 1k trigger
    const out = await compact(parts(convo(20_000)), mkCtx(store, state, reduce), () => {});
    expect(out.compacted).toBe(true);
    const snap = store.get(addressKey({ by: "tool", toolCallId: "tc_1" })) as PartSnapshot;
    expect(snap?.method).toBe("llm");
  });
});

describe("compactStep — gate-first (v7): pass through below threshold, compact above", () => {
  it("below trigger → returns the EXACT input untouched; stored reductions are NOT applied (no replay/convert)", async () => {
    const store = createSnapshotStore({ taskId: "t1" });
    // A stored reduction exists. The OLD every-step-replay design swapped it in even below gate; the
    // gate-first design must leave the carried-forward messages alone (v7: prefix already compacted).
    await store.put(addressKey({ by: "tool", toolCallId: "tc_1" }), {
      kind: "part",
      method: "llm",
      part: { type: "text", text: "tiny" } as never,
      rawTokens: 5000,
      reducedTokens: 20,
    });
    const input = convo(20_000);
    const out = await compactStep(input, mkCtx(store, createCompactionState()), 0, () => {}); // no anchor → under trigger
    expect(out.compactedTokens).toBeNull(); // no compaction happened
    expect(out.messages).toBe(input); // SAME reference → zero conversion, pure pass-through
    expect(JSON.stringify(out.messages)).toContain("x".repeat(1000)); // raw survives — stored "tiny" NOT swapped in
  });

  it("at/over trigger → takes the compact path (converts + reduces the raw tool)", async () => {
    const store = createSnapshotStore({ taskId: "t1" });
    const reduce: PartReducer = async (pm) => {
      const part = { type: "text", text: "COMPACTED" } as never;
      return { part, snapshot: { kind: "part", method: "llm", part, rawTokens: pm.tokens, reducedTokens: 20 } };
    };
    const state = createCompactionState();
    state.seedAnchor(5000, 0); // over the 1k trigger → gate fires
    const out = await compactStep(convo(20_000), mkCtx(store, state, reduce), 0, () => {});
    expect(out.compactedTokens).not.toBeNull(); // compaction ran
    expect(JSON.stringify(out.messages)).not.toContain("x".repeat(1000)); // raw reduced, not passed through
  });

  it("at/over trigger → marks the reduced tool's message as the ③ tool-boundary cache anchor", async () => {
    const store = createSnapshotStore({ taskId: "t1" });
    // Real reducers keep the tool SHAPE (toolCallId intact; only input/output shrink) — mirror that so
    // the ③ anchor can locate the boundary tool by its toolCallId. (The text-stub reducer above loses it.)
    const reduceTool: PartReducer = async (pm) => {
      const part = { ...(pm.part as object), output: { compacted: true } } as never;
      return { part, snapshot: { kind: "part", method: "llm", part, rawTokens: pm.tokens, reducedTokens: 20 } };
    };
    const state = createCompactionState();
    state.seedAnchor(5000, 0); // over trigger → gate fires → tool reduced
    const out = await compactStep(convo(20_000), mkCtx(store, state, reduceTool), 0, () => {});
    const hasBoundary = out.messages.some(
      (m) =>
        Array.isArray(m.content) &&
        m.content.some(
          (p) =>
            (p as { providerOptions?: { aibuddy?: { toolBoundary?: unknown } } }).providerOptions?.aibuddy
              ?.toolBoundary === true,
        ),
    );
    expect(hasBoundary).toBe(true); // ③ tool-boundary marker on a block of the reduced tool's message (part-level)
  });
});

/**
 * Collect tool-call / tool-result ids + the role sequence from a ModelMessage[]. The provider
 * contract: every tool-result has a matching tool-call (no orphan either way), and no two adjacent
 * messages share a role. This is the invariant a DROP must not break (dropping a tool must remove
 * its call AND result together, since they are one atomic UIMessage part).
 */
function structure(messages: ModelMessage[]): { calls: string[]; results: string[]; roles: string[] } {
  const calls: string[] = [];
  const results: string[] = [];
  const roles: string[] = [];
  for (const msg of messages) {
    roles.push(msg.role);
    const content = msg.content;
    if (typeof content === "string") continue;
    for (const part of content as Array<Record<string, unknown>>) {
      if (part.type === "tool-call") calls.push(String(part.toolCallId));
      if (part.type === "tool-result") results.push(String(part.toolCallId));
    }
  }
  return { calls, results, roles };
}

/** Two tool turns, tunable output size each — lets a drop hit only the oldest. */
function twoToolConvo(size1: number, size2: number): ModelMessage[] {
  return [
    { role: "user", content: "start" },
    {
      role: "assistant",
      content: [{ type: "tool-call", toolCallId: "tc_old", toolName: "read", input: { path: "a" } }],
    },
    {
      role: "tool",
      content: [
        {
          type: "tool-result",
          toolCallId: "tc_old",
          toolName: "read",
          output: { type: "json", value: { d: "x".repeat(size1) } },
        },
      ],
    },
    {
      role: "assistant",
      content: [{ type: "tool-call", toolCallId: "tc_new", toolName: "read", input: { path: "b" } }],
    },
    {
      role: "tool",
      content: [
        {
          type: "tool-result",
          toolCallId: "tc_new",
          toolName: "read",
          output: { type: "json", value: { d: "x".repeat(size2) } },
        },
      ],
    },
  ] as unknown as ModelMessage[];
}

// Retired: these asserted the OLD removal-based drop (tool pair deleted → text placeholder). Explicit
// drop now KEEPS a valid tool pair (index card: input + a recovery-note output), so there is no orphan
// by construction — the removal assertions no longer describe the mechanism. buildDroppedToolPart's own
// test covers the index-card shape; a drop-declaring-tool integration lives with the audit (tool wiring).
describe.skip("compact — [retired] projected output after a removal-based drop (drop now keeps the pair)", () => {
  it("dropping the sole tool removes BOTH its call and result — no orphan", async () => {
    const store = createSnapshotStore({ taskId: "t1" });
    const state = createCompactionState();
    state.seedAnchor(5000, 0); // over the 1k trigger
    const out = await compact(parts(convo(20_000)), mkCtx(store, state), () => {});
    expect(out.compacted).toBe(true);
    const { calls, results, roles } = structure(out.modelMessages);
    expect(calls).not.toContain("tc_1"); // call gone
    expect(results).not.toContain("tc_1"); // result gone too (atomic) — not orphaned
    // every surviving result still has its call, and vice versa
    expect(new Set(results)).toEqual(new Set(calls));
    // no two adjacent messages share a role (provider alternation)
    expect(roles.every((r, i) => i === 0 || r !== roles[i - 1])).toBe(true);
  });

  it("dropping the OLDEST of two tools keeps the newest pair intact", async () => {
    const store = createSnapshotStore({ taskId: "t1" });
    const state = createCompactionState();
    state.seedAnchor(5000, 0); // over the 1k trigger
    // oldest tool huge, newest small → oldest-first drop hits tc_old, stops before tc_new.
    const out = await compact(parts(twoToolConvo(20_000, 20)), mkCtx(store, state), () => {});
    const { calls, results } = structure(out.modelMessages);
    expect(calls).toContain("tc_new"); // newest pair survives
    expect(results).toContain("tc_new");
    expect(calls).not.toContain("tc_old"); // oldest dropped, both sides gone
    expect(results).not.toContain("tc_old");
    expect(new Set(results)).toEqual(new Set(calls)); // no orphan
  });
});

describe("compact — anchor affects the gate (real anchor + increment)", () => {
  it("a seeded anchor pushes a raw-under-trigger context over trigger → gate fires", async () => {
    const store = createSnapshotStore({ taskId: "t1" });
    const state = createCompactionState();
    state.seedAnchor(5000, 0); // seeded real anchor 5k (well over the 1k trigger), no increment
    const out = await compact(parts(convo(40)), mkCtx(store, state), () => {}); // raw estimate well under trigger
    // The gate reads the decision (anchor + increment = 5k), NOT the tiny raw char-estimate → it fires.
    // (The lone tool here is well below the size gate, so nothing is individually reducible — the point
    // of this test is the gate decision, not what reduce then does.)
    expect(out.compacted).toBe(true);
  });

  it("no anchor → the same tiny context stays under trigger (replay-only)", async () => {
    const store = createSnapshotStore({ taskId: "t1" });
    const out = await compact(parts(convo(40)), mkCtx(store, createCompactionState()), () => {});
    expect(out.compacted).toBe(false);
  });
});

describe("runPreflight — cross-turn anchor seed", () => {
  it("seeds the persisted anchor from the store into the shared state", async () => {
    const store = createSnapshotStore({ taskId: "t1" });
    // 500 < trigger(1000); this test only asserts the cross-turn seed, not folding.
    await store.put(ANCHOR_KEY, { kind: "anchor", prevRealTokens: 500 });
    const state = createCompactionState();
    await runPreflight([], {
      store,
      state,
      partReducer: neverShrink,
      budget,
      assistantId: "a1",
      summaryReducer: uselessFloor,
      normalizers: {},
    });
    expect(state.anchor()).toBe(500); // seeded from the persisted real anchor
  });

  it("no persisted anchor → seeds the fixed overhead as the cold anchor floor (not 0)", async () => {
    const store = createSnapshotStore({ taskId: "t1" });
    const state = createCompactionState();
    const ctx: CompactContext = {
      store,
      state,
      partReducer: neverShrink,
      budget: { ...budget, overhead: { instructionsTokens: 30_000, toolsTokens: 4200 } },
      assistantId: "a1",
      summaryReducer: uselessFloor,
      normalizers: {},
    };
    // step0 的真实 input 恒含 overhead;冷启种 overhead(34.2k)而非 0,predicted 才不比实测少一个 overhead。
    // 引擎恒有种入、不回落 agent-loop 的 `overhead + 全量估` 兜底,故必须在 runPreflight 补进。
    await runPreflight([], ctx);
    expect(state.anchor()).toBe(34_200);
  });
});

// AppMessage (UI-shaped) fixtures — runPreflight reconstructs these into ModelMessages.
const userAppMsg = (id: string, text: string): AppMessage =>
  ({ id, role: "user", parts: [{ type: "text", text }] }) as unknown as AppMessage;
const toolAppMsg = (id: string, toolCallId: string, outputSize: number): AppMessage =>
  ({
    id,
    role: "assistant",
    parts: [
      {
        type: "tool-read",
        toolCallId,
        state: "output-available",
        input: { path: "x" },
        output: { data: "x".repeat(outputSize) },
      },
    ],
  }) as unknown as AppMessage;

describe("runPreflight — long-horizon: replays the persisted checkpoint → bounded M0", () => {
  it("folds old history into the stored summary instead of returning it raw", async () => {
    const store = createSnapshotStore({ taskId: "t1" });
    // A prior turn's floor folded history through tc_old. Persist that summary (the checkpoint).
    const coverage = addressKey({ by: "tool", toolCallId: "tc_old" });
    await store.put(summaryKey(coverage), {
      kind: "summary",
      content: "compacted older history",
      coverage,
      prevKey: null,
      seq: 0,
      reducedTokens: 20,
    });
    // Raw DB history = a huge old tool (covered by the summary) + a small recent turn. This is what the
    // full history reconstructs to on a long-horizon task; preflight must fold it, NOT hand it over raw.
    const rawHistory: AppMessage[] = [
      userAppMsg("u1", "do the old thing"),
      toolAppMsg("a1", "tc_old", 40_000),
      userAppMsg("u2", "do the recent thing"),
      toolAppMsg("a2", "tc_recent", 40),
    ];
    const m0 = await runPreflight(rawHistory, {
      store,
      state: createCompactionState(),
      partReducer: neverShrink,
      budget,
      assistantId: "a1",
      summaryReducer: uselessFloor,
      normalizers: {},
    });

    const serialized = JSON.stringify(m0);
    expect(serialized).toContain("## Task Context"); // summary materialized as the leading block
    expect(serialized).toContain("compacted older history");
    expect(serialized).not.toContain("x".repeat(1000)); // the 40k-char old tool output folded away → bounded

    // ② cache anchor: the leading Task Context block must carry the `aibuddy.summaryBoundary` marker at
    // PART level (on its content block — so it survives convertToLanguageModelPrompt) so the provider-
    // boundary cache pass can anchor the summary breakpoint. Regression guard — this wiring was dropped in
    // the single-engine consolidation (git 5dae7db9) and restored via markSummaryBoundary.
    const headParts = Array.isArray(m0[0].content) ? m0[0].content : [];
    const summaryBlock = headParts[headParts.length - 1] as {
      providerOptions?: { aibuddy?: { summaryBoundary?: unknown } };
    };
    expect(summaryBlock?.providerOptions?.aibuddy?.summaryBoundary).toBe(true);
  });
});

describe("compact — replay applies stored forms to the projection (independent of the anchor gate)", () => {
  it("a pre-stored tiny form is swapped into the output; anchor under trigger → replay-only", async () => {
    const store = createSnapshotStore({ taskId: "t1" });
    await store.put(addressKey({ by: "tool", toolCallId: "tc_1" }), {
      kind: "part",
      method: "llm",
      part: { type: "text", text: "tiny" } as never,
      rawTokens: 5000,
      reducedTokens: 20,
    });
    const state = createCompactionState();
    state.seedAnchor(300, 0); // anchor reflects the already-reduced reality → under the 1k trigger
    const out = await compact(parts(convo(20_000)), mkCtx(store, state), () => {});
    expect(out.compacted).toBe(false); // gate is anchor-based and under trigger → no new reduction
    expect(JSON.stringify(out.modelMessages)).not.toContain("x".repeat(1000)); // raw swapped out by replay
  });
});

describe("runPreflight — cold increment covers the WHOLE conversation, not just the tail", () => {
  it("no anchor + prior history → increment = tokensOf(all parts) (pre-tail history is counted)", async () => {
    const store = createSnapshotStore({ taskId: "t1" });
    const state = createCompactionState();
    const ctx: CompactContext = {
      store,
      state,
      partReducer: neverShrink,
      budget: { ...budget, overhead: { instructionsTokens: 100, toolsTokens: 0 } },
      assistantId: "a1",
      summaryReducer: uselessFloor,
      normalizers: {},
    };
    // A large pre-tail user message, an assistant turn, then a tiny trailing user input. With NO
    // measured anchor, `tailUserTokens` would count only the trailing "b" (~1 token) and miss the big
    // message before the assistant. Cold must estimate the whole conversation instead.
    const history: AppMessage[] = [
      userAppMsg("u1", "x".repeat(8000)),
      toolAppMsg("a1", "tc_1", 40),
      userAppMsg("u2", "b"),
    ];
    await runPreflight(history, ctx);
    // predicted = overhead(100) + tokensOf(ALL parts). The 8k-char pre-tail message dominates, so
    // predicted is far above a tail-only estimate (overhead + ~1). Guards against regressing to tail.
    expect(state.predictedTokens).toBeGreaterThan(1000);
  });
});
