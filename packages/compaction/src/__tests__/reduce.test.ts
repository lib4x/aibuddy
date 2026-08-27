/**
 * reduceToBudget mechanics, exercised through replay-then-reduce (what compact does, minus the
 * gate). Uses a FAKE injected `reduce` so it stays pure. Guards: replay-then-measure (replay alone
 * can suffice), reduce applied to tool parts, `null`-reduce → SKIP (drop is NEVER framework-initiated),
 * floor (summary) as the only floor — effective → folds, declines (summary not smaller) → overflow, reductions stored.
 */

import { describe, expect, it } from "vitest";

import type { BudgetPolicy } from "../budget";
import { reduceToBudget, type ReduceOptions } from "../compact";
import { RAW_WINDOW_STEPS } from "../config";
import { addressKey, type PartAddress, type PartMessage, type UIPart } from "../part-message";
import { replay, type PartReducer, type ReduceDeps, type SummaryReducer } from "../reducers";
import { createSnapshotStore, type PartSnapshot, type SnapshotStore } from "../snapshot/snapshot-store";

// The replay+reduce pipeline in one call (compact splits these around its gate; here we test the pair).
// Gate off by default (reduceMinTokens: 0) so these scale-free mechanics tests can use tiny token sizes;
// the size-gate itself is exercised separately. A test can override reduceMinTokens via `opts`.
const replayThenReduce = (raw: PartMessage[], store: SnapshotStore, deps: ReduceDeps, opts: ReduceOptions) =>
  reduceToBudget(replay(raw, store), store, deps, { reduceMinTokens: 0, ...opts });

// Only trigger / stop drive reduce; wEff / overhead / buffer just fill out the BudgetPolicy shape.
const bp = (trigger: number, stop: number): BudgetPolicy => ({
  wEff: trigger + stop,
  overhead: { instructionsTokens: 0, toolsTokens: 0 },
  buffer: trigger - stop,
  trigger,
  stop,
});

const textPart = (text: string): UIPart => ({ type: "text", text }) as UIPart;

const pm = (id: string, tokens: number, by: PartAddress["by"] = "tool"): PartMessage => ({
  address: by === "tool" ? { by: "tool", toolCallId: id } : { by: "content", hash: id },
  role: "assistant",
  tokens,
  part: textPart(`raw ${id}`),
});

/** Fake reduce: halves the token count, method "llm". Returns null for ids in `unshrinkable`. */
const fakeShrink =
  (unshrinkable = new Set<string>()): PartReducer =>
  async (p) => {
    const id = p.address.by === "tool" ? p.address.toolCallId : "?";
    if (unshrinkable.has(id)) return null;
    const reducedTokens = Math.floor(p.tokens / 2);
    const part = textPart(`shrunk ${id}`);
    return { part, snapshot: { kind: "part", method: "llm", part, rawTokens: p.tokens, reducedTokens } };
  };

// A floor that always DECLINES: the minted "summary" is never smaller than the prefix, so reduce's
// "summary not smaller → skip" guard leaves it unfolded. Lets a no-fold outcome be exercised with the
// floor PRESENT (which production always is) — tests then assert "reduce can't fold → overflow, never drop".
const uselessFloor: SummaryReducer = async () => ({ content: "", reducedTokens: Number.MAX_SAFE_INTEGER });
const neverShrink: ReduceDeps = { partReducer: async () => null, summaryReducer: uselessFloor };

describe("reduce — Phase 1/2 replay then measure", () => {
  it("under trigger after replay → returns immediately, no reduction", async () => {
    const store = createSnapshotStore({ taskId: "t1" });
    const parts = [pm("a", 100), pm("b", 100)];
    const res = await replayThenReduce(parts, store, neverShrink, { budget: bp(1000, 500) });
    expect(res.overflowed).toBe(false);
    expect(res.tokensAfter).toBe(200);
    expect([...store.parts().keys()]).toEqual([]); // nothing reduced
  });

  it("replay alone can drop under trigger (stored form applied before measuring)", async () => {
    const store = createSnapshotStore({ taskId: "t1" });
    // pre-store a tiny compacted form for the huge tool 'a'
    await store.put(addressKey({ by: "tool", toolCallId: "a" }), {
      kind: "part",
      method: "llm",
      part: textPart("tiny"),
      rawTokens: 9000,
      reducedTokens: 50,
    });
    const parts = [pm("a", 9000), pm("b", 100)];
    const res = await replayThenReduce(parts, store, neverShrink, { budget: bp(1000, 500) });
    expect(res.tokensAfter).toBe(150); // 50 (replayed) + 100
    expect(res.overflowed).toBe(false);
  });
});

describe("reduce — Phase 3 continue", () => {
  it("no reduce hit + floor declines → nothing reduced, overflows (drop is never framework-initiated)", async () => {
    const store = createSnapshotStore({ taskId: "t1" });
    const parts = [pm("a", 400), pm("b", 400), pm("c", 400)]; // 1200 total
    const res = await replayThenReduce(parts, store, neverShrink, { budget: bp(1000, 700) });
    // reduce misses on all + floor declines → per-part reduce skips them; nothing folds → still over trigger.
    expect(res.tokensAfter).toBe(1200);
    expect(res.overflowed).toBe(true);
    expect([...store.parts().keys()]).toEqual([]); // nothing dropped
  });

  it("reduce keeps more content than drop", async () => {
    const store = createSnapshotStore({ taskId: "t1" });
    const parts = [pm("a", 800), pm("b", 800)]; // 1600
    const res = await replayThenReduce(
      parts,
      store,
      { partReducer: fakeShrink(), summaryReducer: uselessFloor },
      { budget: bp(1000, 700) },
    );
    const aSnap = store.get(addressKey({ by: "tool", toolCallId: "a" })) as PartSnapshot;
    expect(aSnap?.method).toBe("llm"); // shrunk, not dropped
    expect(res.overflowed).toBe(false);
  });

  it("reduce returns null → part is SKIPPED, not framework-dropped", async () => {
    const store = createSnapshotStore({ taskId: "t1" });
    const parts = [pm("a", 5000)]; // one huge part, unshrinkable
    const res = await replayThenReduce(
      parts,
      store,
      { partReducer: fakeShrink(new Set(["a"])), summaryReducer: uselessFloor },
      { budget: bp(1000, 700) },
    );
    expect([...store.parts().keys()]).toEqual([]); // left raw — no fallback drop
    expect(res.tokensAfter).toBe(5000);
    expect(res.overflowed).toBe(true); // floor declines to fold it → over trigger
  });

  it("skips ephemeral parts (never individually targeted)", async () => {
    const store = createSnapshotStore({ taskId: "t1" });
    const positional: PartMessage = {
      address: { by: "ephemeral", at: "0:0" },
      role: "assistant",
      tokens: 5000,
      part: textPart("reasoning"),
    };
    const res = await replayThenReduce([positional], store, neverShrink, {
      budget: bp(1000, 700),
    });
    expect(res.overflowed).toBe(true); // can't reduce an ephemeral part → still over trigger
    expect([...store.parts().keys()]).toEqual([]);
  });

  it("size gate: a tool below reduceMinTokens is NOT individually reduced (floor-only, like content)", async () => {
    const store = createSnapshotStore({ taskId: "t1" });
    // Small tool (300 tok) with the gate on (reduceMinTokens 2500) — below the line → left raw, never dropped.
    const parts = [pm("a", 300)];
    const res = await replayThenReduce(parts, store, neverShrink, { budget: bp(100, 50), reduceMinTokens: 2500 });
    expect([...store.parts().keys()]).toEqual([]); // not dropped
    expect(res.overflowed).toBe(true); // can't individually reduce it → still over (an effective floor would fold it; this one declines)
  });

  it("size gate: a tool at/above reduceMinTokens IS reducible (reduce attempted + applied)", async () => {
    const store = createSnapshotStore({ taskId: "t1" });
    const parts = [pm("a", 3000)];
    await replayThenReduce(
      parts,
      store,
      { partReducer: fakeShrink(), summaryReducer: uselessFloor },
      { budget: bp(1000, 700), reduceMinTokens: 2500 },
    );
    const aSnap = store.get(addressKey({ by: "tool", toolCallId: "a" })) as PartSnapshot;
    expect(aSnap?.method).toBe("llm"); // ≥ gate → reduce ran; < gate would be left untouched
  });
});

describe("reduce — only the new increment is reduced (skip already-stored parts)", () => {
  const storedA: PartSnapshot = {
    kind: "part",
    method: "llm",
    part: textPart("A-compacted"),
    rawTokens: 5000,
    reducedTokens: 30,
  };

  it("with floor (fold injected): skips a part already shrunk in a prior pass — no re-reduce, keeps its form", async () => {
    const store = createSnapshotStore({ taskId: "t1" });
    await store.put(addressKey({ by: "tool", toolCallId: "a" }), storedA);
    const shrinkCalls: string[] = [];
    const spyShrink: PartReducer = async (p) => {
      shrinkCalls.push(p.address.by === "tool" ? p.address.toolCallId : "?");
      return null;
    };
    const parts = [pm("a", 5000), pm("b", 5000)]; // replay shrinks 'a' → 30
    // fold present → floor available → already-shrunk 'a' is left for the summary.
    await replayThenReduce(
      parts,
      store,
      { partReducer: spyShrink, summaryReducer: async () => ({ content: "S", reducedTokens: 10 }) },
      {
        budget: bp(1000, 700),
      },
    );

    expect(shrinkCalls).not.toContain("a"); // already stored → not re-shrunk
    expect(shrinkCalls).toContain("b"); // only the new increment
    const aSnap = store.get(addressKey({ by: "tool", toolCallId: "a" })) as PartSnapshot;
    expect(aSnap.method).toBe("llm"); // kept (floor will fold it, not a drop)
    expect(aSnap.reducedTokens).toBe(30);
  });

  it("floor declines + already-shrunk-but-still-large part → left as-is (no drop escalation), overflows", async () => {
    const store = createSnapshotStore({ taskId: "t1" });
    // 'a' was shrunk before but is STILL large (2000); it's the only reducible part left.
    await store.put(addressKey({ by: "tool", toolCallId: "a" }), {
      kind: "part",
      method: "llm",
      part: textPart("still large"),
      rawTokens: 5000,
      reducedTokens: 2000,
    });
    const parts = [pm("a", 2000)]; // replay applies the 2000-token shrunk form
    const res = await replayThenReduce(parts, store, neverShrink, { budget: bp(1000, 700) });

    // Floor declines to fold it and no framework drop → it stays at its shrunk form; over trigger.
    expect(res.overflowed).toBe(true);
    const aSnap = store.get(addressKey({ by: "tool", toolCallId: "a" })) as PartSnapshot;
    expect(aSnap.method).toBe("llm"); // unchanged — not escalated to drop
  });

  it("never re-touches a part already dropped (terminal)", async () => {
    const store = createSnapshotStore({ taskId: "t1" });
    await store.put(addressKey({ by: "tool", toolCallId: "a" }), {
      kind: "part",
      method: "drop",
      part: textPart("[dropped]"),
      rawTokens: 5000,
      reducedTokens: 12,
    });
    const parts = [pm("a", 12)];
    const res = await replayThenReduce(parts, store, neverShrink, { budget: bp(1000, 700) });
    expect(res.overflowed).toBe(false); // 12 ≤ trigger anyway; terminal 'a' untouched
    const aSnap = store.get(addressKey({ by: "tool", toolCallId: "a" })) as PartSnapshot;
    expect(aSnap.reducedTokens).toBe(12); // unchanged
  });
});

describe("reduce — undroppable parts (signed-reasoning turn) are never dropped", () => {
  const undroppableTool = (id: string, tokens: number): PartMessage => ({
    ...pm(id, tokens, "tool"),
    undroppable: true,
  });

  it("does not drop an undroppable tool part (would orphan the thinking signature) → left raw", async () => {
    const store = createSnapshotStore({ taskId: "t1" });
    const parts = [undroppableTool("a", 5000)]; // over budget, but undroppable + no reduce (step)
    const res = await replayThenReduce(parts, store, neverShrink, { budget: bp(1000, 700) });
    expect([...store.parts().keys()]).toEqual([]); // not dropped
    expect(res.overflowed).toBe(true); // left raw → still over (correct: better than a 400)
  });

  it("a non-undroppable tool part is ALSO left raw now (drop is never framework-initiated)", async () => {
    const store = createSnapshotStore({ taskId: "t1" });
    const parts = [pm("a", 5000)]; // not undroppable — but nothing framework-drops it either
    const res = await replayThenReduce(parts, store, neverShrink, { budget: bp(1000, 700) });
    expect([...store.parts().keys()]).toEqual([]); // skipped, not dropped
    expect(res.overflowed).toBe(true);
  });
});

describe("reduce — content is never an individual candidate (no per-part recovery pointer)", () => {
  it("content part is left raw (only the summary floor can fold it), never dropped", async () => {
    const store = createSnapshotStore({ taskId: "t1" });
    // reconstruct source is ModelMessage (no message id) → content has no per-part recovery pointer → not reducible.
    const content: PartMessage = {
      address: { by: "content", hash: "h" },
      role: "assistant",
      tokens: 5000,
      part: textPart("huge assistant prose"),
    };
    const res = await replayThenReduce([content], store, neverShrink, { budget: bp(1000, 700) });
    expect(res.overflowed).toBe(true); // not individually reducible → still over (an effective floor would fold it; this one declines)
    expect([...store.parts().keys()]).toEqual([]); // nothing dropped
  });
});

describe("reduce — floor (fold)", () => {
  const covered = Array.from({ length: 10 }, (_, i) => pm(`p${i}`, 400, "content")); // 4000 total

  it("summarizes the oldest prefix when per-part drop still exceeds trigger", async () => {
    const store = createSnapshotStore({ taskId: "t1" });
    const summaryReducer = async () => ({ content: "SUMMARY", reducedTokens: 10 });
    const res = await replayThenReduce(
      covered.slice(),
      store,
      { partReducer: neverShrink.partReducer, summaryReducer },
      { budget: bp(100, 50) },
    );
    // drops alone (~15 tok each ≈ 150) still > trigger 100 → floor summarizes oldest prefix into SUMMARY
    expect(store.latestSummary()?.content).toBe("SUMMARY");
    expect(res.tokensAfter).toBeLessThanOrEqual(100);
    expect(res.overflowed).toBe(false);
    // the summary head replaced the covered prefix (rendered with the Task Context framing header)
    expect((res.parts[0].part as { text: string }).text).toContain("SUMMARY");
  });

  it("snaps the fold boundary to a stably-addressed part (coverage is recomputable from raw)", async () => {
    const store = createSnapshotStore({ taskId: "t1" });
    const summaryReducer = async () => ({ content: "S", reducedTokens: 10 });
    // Tail (newest) parts are ephemeral-addressed (reasoning); the token boundary would land on one.
    const stable = pm("tc_old", 400, "content"); // older, stably addressed
    const reasoning = (i: number): PartMessage => ({
      address: { by: "ephemeral", at: `9:${i}` },
      role: "assistant",
      tokens: 400,
      part: textPart(`reasoning ${i}`),
    });
    const parts = [stable, reasoning(0), reasoning(1), reasoning(2), reasoning(3), reasoning(4)];
    await replayThenReduce(
      parts,
      store,
      { partReducer: neverShrink.partReducer, summaryReducer },
      {
        budget: bp(100, 50),
      },
    );
    // coverage must be the content part's key, not an ephemeral key
    expect(store.latestSummary()?.coverage).toBe(addressKey({ by: "content", hash: "tc_old" }));
  });

  it("skips a non-first-occurrence content anchor (dup hash) → snaps to a uniquely-addressed part", async () => {
    const store = createSnapshotStore({ taskId: "t1" });
    const summaryReducer = async () => ({ content: "S", reducedTokens: 10 });
    // Two parts with IDENTICAL ≥300-tok content share one addressKey (c:d). A naive snap-back would
    // pick the LATER twin (idx 2) as the coverage boundary, but applySummary's findIndex(coverage)
    // matches the EARLIER twin (idx 0) → collapses the wrong (shorter) prefix, duplicating idx 1-2.
    // The fix must skip the colliding twin and snap to the unique tool anchor at idx 1 instead.
    const dup = (): PartMessage => ({
      address: { by: "content", hash: "d" },
      role: "assistant",
      tokens: 400,
      part: textPart("identical body"),
    });
    const tail = (i: number): PartMessage => ({
      address: { by: "ephemeral", at: `9:${i}` },
      role: "assistant",
      tokens: 60,
      part: textPart(`r${i}`),
    });
    const parts = [dup(), pm("t1", 400, "tool"), dup(), tail(0), tail(1)];
    await replayThenReduce(
      parts,
      store,
      { partReducer: neverShrink.partReducer, summaryReducer },
      { budget: bp(100, 50) },
    );
    const coverage = store.latestSummary()?.coverage;
    expect(coverage).toBe(addressKey({ by: "tool", toolCallId: "t1" })); // unique anchor, not c:d
    // …and it resolves unambiguously (findIndex, as applySummary does) to exactly that part.
    expect(parts.findIndex((p) => addressKey(p.address) === coverage)).toBe(1);
  });

  it("records the coverage boundary + generation seq for the iterative chain", async () => {
    const store = createSnapshotStore({ taskId: "t1" });
    const summaryReducer = async () => ({ content: "S", reducedTokens: 10 });
    await replayThenReduce(
      covered.slice(),
      store,
      { partReducer: neverShrink.partReducer, summaryReducer },
      { budget: bp(100, 50) },
    );
    const summary = store.latestSummary();
    expect(summary?.seq).toBe(0);
    expect(summary?.prevKey).toBe(null);
    expect(summary?.coverage).toMatch(/^c:/); // boundary was a content part
  });

  it("floor can't help (summary not smaller) → nothing dropped, overflows (no last-resort drop)", async () => {
    const store = createSnapshotStore({ taskId: "t1" });
    // 'a' was shrunk on a prior turn but is STILL large (2000) — the main loop defers it to the summary.
    await store.put(addressKey({ by: "tool", toolCallId: "a" }), {
      kind: "part",
      method: "llm",
      part: textPart("still large"),
      rawTokens: 5000,
      reducedTokens: 2000,
    });
    const parts = [pm("a", 2000)]; // replay applies the 2000-token shrunk form
    // Floor is present but the minted summary is NOT smaller than the prefix → floor skips it.
    const bloatSummary = async () => ({ content: "S", reducedTokens: 9999 });
    const res = await replayThenReduce(
      parts,
      store,
      { partReducer: neverShrink.partReducer, summaryReducer: bloatSummary },
      { budget: bp(1000, 700) },
    );
    // Floor declined + no framework/last-resort drop → over trigger, 'a' unchanged.
    expect(res.overflowed).toBe(true);
    const aSnap = store.get(addressKey({ by: "tool", toolCallId: "a" })) as PartSnapshot;
    expect(aSnap.method).toBe("llm"); // unchanged — not upgraded to drop
    expect(store.latestSummary()).toBeUndefined(); // the counterproductive summary was NOT persisted
  });
});

describe("reduce — recent-step protection (RAW_WINDOW_STEPS)", () => {
  // Protection is by STEP, not tokens: a step ≈ one assistant message. Parametrized on the actual
  // env-configurable window so a changed default / env override doesn't break the assertions.
  const PROTECT = RAW_WINDOW_STEPS;
  const OLD = 3; // old steps beyond the protected window

  // One tool part per step, in ascending step order.
  const stepPart = (stepIdx: number, tokens: number): PartMessage => ({
    address: { by: "tool", toolCallId: `s${stepIdx}` },
    role: "assistant",
    tokens,
    part: textPart(`raw s${stepIdx}`),
    stepIdx,
  });
  const toolKey = (stepIdx: number) => addressKey({ by: "tool", toolCallId: `s${stepIdx}` });
  // OLD big steps (2000) then PROTECT small steps (100). Old-reduce alone (halving) can dip under a
  // loose budget, leaving the protected window untouched.
  const build = () => Array.from({ length: OLD + PROTECT }, (_, k) => stepPart(k, k < OLD ? 2000 : 100));

  it("shrinks OLD steps but PROTECTS the last N steps when old-reduce alone gets under budget", async () => {
    const store = createSnapshotStore({ taskId: "t1" });
    const afterOldShrink = OLD * 1000 + PROTECT * 100; // old halved + recent still raw
    const res = await replayThenReduce(
      build(),
      store,
      { partReducer: fakeShrink(), summaryReducer: uselessFloor },
      {
        budget: bp(afterOldShrink + 200, 1000), // trigger just above the post-old-reduce size → no breakthrough
      },
    );
    for (let k = 0; k < OLD; k++) expect(store.get(toolKey(k))).toBeDefined(); // old shrunk
    for (let k = OLD; k < OLD + PROTECT; k++) expect(store.get(toolKey(k))).toBeUndefined(); // recent protected
    expect(res.overflowed).toBe(false);
  });

  it("BREAKTHROUGH: shrinks recent steps too once old-reduce (+ summary) can't fit — last resort only", async () => {
    const store = createSnapshotStore({ taskId: "t1" });
    // Absurdly low trigger + floor declines → old-reduce can't get under → must break into the protected window.
    const res = await replayThenReduce(
      build(),
      store,
      { partReducer: fakeShrink(), summaryReducer: uselessFloor },
      { budget: bp(100, 50) },
    );
    expect(store.get(toolKey(OLD))).toBeDefined(); // a protected step DID get shrunk (protection yields last)
    expect(res.overflowed).toBe(true); // even shrinking everything can't fit this tiny budget
  });
});

describe("reduce — step-atomic boundaries (a generation is one unit)", () => {
  // Parts of one model generation, including parallel tool calls, share a stepIdx.
  const toolStep = (id: string, stepIdx: number, tokens: number): PartMessage => ({
    address: { by: "tool", toolCallId: id },
    role: "assistant",
    tokens,
    part: textPart(`raw ${id}`),
    stepIdx,
  });
  const tKey = (id: string) => addressKey({ by: "tool", toolCallId: id });

  it("FOLD: coverage snaps to a parallel step's LAST tool — never bisects the generation", async () => {
    const store = createSnapshotStore({ taskId: "t1" });
    const PROTECT = RAW_WINDOW_STEPS;
    const summaryReducer = async () => ({ content: "S", reducedTokens: 10 });
    // step 1 fires 3 parallel searches (same stepIdx), OLD — before the protected near-window. PROTECT tiny
    // recent steps follow so the search generation is foldable (FLOOR now respects the same near-window as
    // sweep). keepTokens (= stop 550) lands between search_b and search_c: acc from tail = PROTECT*10 + sc(400)
    // ≤ 550, +sb(400) > 550 → naive tokBoundary is search_b, which would fold only {old0, sa, sb} and leave
    // search_c raw (summary omits one of the three). Step-align snaps the anchor forward to search_c so the
    // whole generation folds together — and the forward move stops at the protected boundary.
    const parts: PartMessage[] = [
      toolStep("old0", 0, 400),
      toolStep("search_a", 1, 400),
      toolStep("search_b", 1, 400),
      toolStep("search_c", 1, 400),
      ...Array.from({ length: PROTECT }, (_, k) => toolStep(`r${k}`, k + 2, 10)),
    ];
    const res = await replayThenReduce(
      parts,
      store,
      { partReducer: neverShrink.partReducer, summaryReducer },
      { budget: bp(600, 550) },
    );
    const coverage = store.latestSummary()?.coverage;
    expect(coverage).toBe(tKey("search_c")); // whole step 1 folded, not the mid-step search_b
    // …and it resolves (findIndex, as applySummary does) to the step's last tool.
    expect(parts.findIndex((p) => addressKey(p.address) === coverage)).toBe(3);
    expect(res.overflowed).toBe(false);
  });

  it("FOLD: skips a step whose trailing part has no stable address", async () => {
    const store = createSnapshotStore({ taskId: "t1" });
    const summaryReducer = async () => ({ content: "S", reducedTokens: 10 });
    const parts: PartMessage[] = [
      toolStep("old0", 0, 1000),
      toolStep("tool", 1, 1000),
      {
        address: { by: "ephemeral", at: "1:1" },
        role: "assistant",
        tokens: 100,
        part: { type: "reasoning", text: "trailing" } as UIPart,
        stepIdx: 1,
      },
      ...Array.from({ length: RAW_WINDOW_STEPS }, (_, index) => toolStep(`recent${index}`, index + 2, 10)),
    ];

    await replayThenReduce(
      parts,
      store,
      { partReducer: neverShrink.partReducer, summaryReducer },
      { budget: bp(600, 550) },
    );
    expect(store.latestSummary()?.coverage).toBe(tKey("old0"));
  });

  it("SWEEP: finishing the current generation once under stop (does not leave a parallel sibling raw)", async () => {
    const store = createSnapshotStore({ taskId: "t1" });
    const PROTECT = RAW_WINDOW_STEPS;
    // step 0 = one OLD generation with 2 parallel tools; then PROTECT small recent steps (protected).
    const parts: PartMessage[] = [
      toolStep("o1", 0, 2000),
      toolStep("o2", 0, 2000),
      ...Array.from({ length: PROTECT }, (_, k) => toolStep(`r${k}`, k + 1, 100)),
    ];
    // Shrinking o1 alone (2000→1000) already dips to stop; part-granular would stop there and leave o2 raw.
    // Step-align finishes step 0 → o2 also shrunk. Recent steps stay untouched.
    const afterO1 = 3000 + PROTECT * 100; // o1 halved + o2 raw + recent
    const res = await replayThenReduce(
      parts,
      store,
      { partReducer: fakeShrink(), summaryReducer: uselessFloor },
      {
        budget: bp(afterO1 + 100, afterO1), // trigger just above post-o1 size; stop exactly at it
      },
    );
    expect(store.get(tKey("o1"))).toBeDefined();
    expect(store.get(tKey("o2"))).toBeDefined(); // same generation → also shrunk, not left mid-step
    for (let k = 0; k < PROTECT; k++) expect(store.get(tKey(`r${k}`))).toBeUndefined(); // recent protected
    expect(res.overflowed).toBe(false);
  });

  it("FLOOR respects the near-window: never summarizes into the protected recent steps", async () => {
    const store = createSnapshotStore({ taskId: "t1" });
    const PROTECT = RAW_WINDOW_STEPS;
    // OLD foldable prefix + PROTECT LARGE recent steps whose combined size (PROTECT*500) exceeds keepTokens
    // (= stop 1500). The naive token boundary would land INSIDE the recent window and fold protected steps;
    // FLOOR must clamp the anchor to the near-window boundary and fold ONLY the old prefix, leaving the
    // shortfall to BREAKTHROUGH (the sole tier that may breach the near-window).
    const parts: PartMessage[] = [
      toolStep("old0", 0, 2000),
      ...Array.from({ length: PROTECT }, (_, k) => toolStep(`r${k}`, k + 1, 500)),
    ];
    const summaryReducer = async () => ({ content: "S", reducedTokens: 10 });
    const res = await replayThenReduce(
      parts,
      store,
      { partReducer: neverShrink.partReducer, summaryReducer },
      {
        budget: bp(3000, 1500), // trigger < total (4500); stop 1500 < recent window (PROTECT*500 = 2500)
      },
    );
    const coverage = store.latestSummary()?.coverage;
    expect(coverage).toBe(tKey("old0")); // only the old prefix folded — recent steps untouched
    for (let k = 0; k < PROTECT; k++) expect(store.get(tKey(`r${k}`))).toBeUndefined(); // recent stay raw
    expect(res.overflowed).toBe(false);
  });
});

describe("reduce — overflow", () => {
  it("all candidates reduced but still > trigger → overflowed", async () => {
    const store = createSnapshotStore({ taskId: "t1" });
    // two content parts; drop leaves ~15 tokens each, but set trigger absurdly low
    const parts = [pm("a", 400, "content"), pm("b", 400, "content")];
    const res = await replayThenReduce(parts, store, neverShrink, { budget: bp(5, 2) });
    expect(res.overflowed).toBe(true); // even all-pointers exceeds trigger=5
  });
});
