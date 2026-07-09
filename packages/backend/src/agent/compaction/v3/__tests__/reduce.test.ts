/**
 * L4 — reduceToBudget mechanics, exercised through replay-then-reduce (what compact does, minus the
 * gate). Uses a FAKE injected `shrink` so it stays pure. Guards: replay-then-measure (replay alone
 * can suffice), oldest-first reduce to stop, preferShrink vs drop, shrink→drop fallback, exhaustion,
 * and that reductions are stored.
 */

import { describe, expect, it } from "vitest";

import type { BudgetPolicy } from "../../budget";
import { reduceToBudget, type ReduceOptions } from "../compact";
import { addressKey, type PartAddress, type PartMessage, type UIPart } from "../part-message";
import { replay, type ReduceDeps } from "../reducers";
import { createSnapshotStore, type PartSnapshot, type SnapshotStore } from "../snapshot-store";

// The replay+reduce pipeline in one call (compact splits these around its gate; here we test the pair).
const replayThenReduce = (raw: PartMessage[], store: SnapshotStore, deps: ReduceDeps, opts: ReduceOptions) =>
  reduceToBudget(replay(raw, store), store, deps, opts);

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
  turnId: "a1",
  tokens,
  part: textPart(`raw ${id}`),
});

/** Fake shrink: halves the token count, method "llm". Returns null for ids in `unshrinkable`. */
const fakeShrink =
  (unshrinkable = new Set<string>()): ReduceDeps["shrink"] =>
  async (p) => {
    const id = p.address.by === "tool" ? p.address.toolCallId : "?";
    if (unshrinkable.has(id)) return null;
    const reducedTokens = Math.floor(p.tokens / 2);
    const part = textPart(`shrunk ${id}`);
    return { part, snapshot: { kind: "part", method: "llm", part, rawTokens: p.tokens, reducedTokens } };
  };

const neverShrink: ReduceDeps = { shrink: async () => null };

describe("reduce — Phase 1/2 replay then measure", () => {
  it("under trigger after replay → returns immediately, no reduction", async () => {
    const store = createSnapshotStore({ taskId: "t1" });
    const parts = [pm("a", 100), pm("b", 100)];
    const res = await replayThenReduce(parts, store, neverShrink, { budget: bp(1000, 500), allowLlmFloor: false });
    expect(res.exhausted).toBe(false);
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
    const res = await replayThenReduce(parts, store, neverShrink, { budget: bp(1000, 500), allowLlmFloor: false });
    expect(res.tokensAfter).toBe(150); // 50 (replayed) + 100
    expect(res.exhausted).toBe(false);
  });
});

describe("reduce — Phase 3 continue", () => {
  it("drops oldest-first until ≤ stop (preferShrink=false)", async () => {
    const store = createSnapshotStore({ taskId: "t1" });
    const parts = [pm("a", 400), pm("b", 400), pm("c", 400)]; // 1200 total
    const res = await replayThenReduce(parts, store, neverShrink, { budget: bp(1000, 700), allowLlmFloor: false });
    // oldest-first: drop 'a' (→~small), recompute; likely ≤ stop after 1-2 drops
    expect(res.tokensAfter).toBeLessThanOrEqual(700);
    expect(res.exhausted).toBe(false);
    // 'a' was dropped and stored with method "drop"
    const aSnap = store.get(addressKey({ by: "tool", toolCallId: "a" })) as PartSnapshot;
    expect(aSnap?.method).toBe("drop");
  });

  it("preferShrink uses shrink (llm), keeping more content than drop", async () => {
    const store = createSnapshotStore({ taskId: "t1" });
    const parts = [pm("a", 800), pm("b", 800)]; // 1600
    const res = await replayThenReduce(
      parts,
      store,
      { shrink: fakeShrink() },
      { budget: bp(1000, 700), allowLlmFloor: true },
    );
    const aSnap = store.get(addressKey({ by: "tool", toolCallId: "a" })) as PartSnapshot;
    expect(aSnap?.method).toBe("llm"); // shrunk, not dropped
    expect(res.exhausted).toBe(false);
  });

  it("shrink→drop fallback: preferShrink but shrink returns null → drops that part", async () => {
    const store = createSnapshotStore({ taskId: "t1" });
    const parts = [pm("a", 5000)]; // one huge part, unshrinkable
    const res = await replayThenReduce(
      parts,
      store,
      { shrink: fakeShrink(new Set(["a"])) },
      {
        budget: bp(1000, 700),
        allowLlmFloor: true,
      },
    );
    const aSnap = store.get(addressKey({ by: "tool", toolCallId: "a" })) as PartSnapshot;
    expect(aSnap?.method).toBe("drop"); // fell back to drop
    expect(res.tokensAfter).toBeLessThanOrEqual(700);
  });

  it("skips position parts (never individually targeted)", async () => {
    const store = createSnapshotStore({ taskId: "t1" });
    const positional: PartMessage = {
      address: { by: "position", at: "0:0" },
      role: "assistant",
      turnId: "a1",
      tokens: 5000,
      part: textPart("reasoning"),
    };
    const res = await replayThenReduce([positional], store, neverShrink, {
      budget: bp(1000, 700),
      allowLlmFloor: false,
    });
    expect(res.exhausted).toBe(true); // can't reduce a position part → still over trigger
    expect([...store.parts().keys()]).toEqual([]);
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

  it("preflight (floor available): skips a part already shrunk in a prior pass — no re-shrink, keeps its form", async () => {
    const store = createSnapshotStore({ taskId: "t1" });
    await store.put(addressKey({ by: "tool", toolCallId: "a" }), storedA);
    const shrinkCalls: string[] = [];
    const spyShrink: ReduceDeps["shrink"] = async (p) => {
      shrinkCalls.push(p.address.by === "tool" ? p.address.toolCallId : "?");
      return null;
    };
    const parts = [pm("a", 5000), pm("b", 5000)]; // replay shrinks 'a' → 30
    // summarize present → floor available → already-shrunk 'a' is left for the summary.
    await replayThenReduce(
      parts,
      store,
      { shrink: spyShrink, summarize: async () => ({ content: "S", reducedTokens: 10 }) },
      {
        budget: bp(1000, 700),
        allowLlmFloor: true,
      },
    );

    expect(shrinkCalls).not.toContain("a"); // already stored → not re-shrunk
    expect(shrinkCalls).toContain("b"); // only the new increment
    const aSnap = store.get(addressKey({ by: "tool", toolCallId: "a" })) as PartSnapshot;
    expect(aSnap.method).toBe("llm"); // kept (floor will fold it, not a drop)
    expect(aSnap.reducedTokens).toBe(30);
  });

  it("step (no floor): escalates an already-shrunk-but-still-large part to a drop instead of dead-ending", async () => {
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
    const res = await replayThenReduce(parts, store, neverShrink, { budget: bp(1000, 700), allowLlmFloor: false });

    // No floor at step → escalate 'a' to a drop rather than returning exhausted.
    expect(res.exhausted).toBe(false);
    const aSnap = store.get(addressKey({ by: "tool", toolCallId: "a" })) as PartSnapshot;
    expect(aSnap.method).toBe("drop");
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
    const res = await replayThenReduce(parts, store, neverShrink, { budget: bp(1000, 700), allowLlmFloor: false });
    expect(res.exhausted).toBe(false); // 12 ≤ trigger anyway; terminal 'a' untouched
    const aSnap = store.get(addressKey({ by: "tool", toolCallId: "a" })) as PartSnapshot;
    expect(aSnap.reducedTokens).toBe(12); // unchanged
  });
});

describe("reduce — pinned parts (signed-reasoning turn) are never dropped", () => {
  const pinnedTool = (id: string, tokens: number): PartMessage => ({ ...pm(id, tokens, "tool"), pinned: true });

  it("does not drop a pinned tool part (would orphan the thinking signature) → left raw", async () => {
    const store = createSnapshotStore({ taskId: "t1" });
    const parts = [pinnedTool("a", 5000)]; // over budget, but pinned + no shrink (step)
    const res = await replayThenReduce(parts, store, neverShrink, { budget: bp(1000, 700), allowLlmFloor: false });
    expect([...store.parts().keys()]).toEqual([]); // not dropped
    expect(res.exhausted).toBe(true); // left raw → still over (correct: better than a 400)
  });

  it("drops a non-pinned tool part as usual", async () => {
    const store = createSnapshotStore({ taskId: "t1" });
    const parts = [pm("a", 5000)]; // not pinned
    await replayThenReduce(parts, store, neverShrink, { budget: bp(1000, 700), allowLlmFloor: false });
    const aSnap = store.get(addressKey({ by: "tool", toolCallId: "a" })) as PartSnapshot;
    expect(aSnap?.method).toBe("drop");
  });
});

describe("reduce — content candidacy depends on recoverability (turnId)", () => {
  it("content WITHOUT turnId (step / in-flight) is not a candidate → left raw", async () => {
    const store = createSnapshotStore({ taskId: "t1" });
    const orphan: PartMessage = {
      address: { by: "content", hash: "h" },
      role: "assistant",
      turnId: null,
      tokens: 5000,
      part: textPart("huge in-flight text"),
    };
    const res = await replayThenReduce([orphan], store, neverShrink, {
      budget: bp(1000, 700),
      allowLlmFloor: false,
    });
    expect(res.exhausted).toBe(true); // can't reduce (no recovery path) → still over
    expect([...store.parts().keys()]).toEqual([]); // nothing dropped
  });

  it("content WITH turnId is a candidate → droppable (recoverable via view_turn)", async () => {
    const store = createSnapshotStore({ taskId: "t1" });
    const content: PartMessage = {
      address: { by: "content", hash: "h" },
      role: "assistant",
      turnId: "a1",
      tokens: 5000,
      part: textPart("old assistant prose"),
    };
    await replayThenReduce([content], store, neverShrink, { budget: bp(1000, 700), allowLlmFloor: false });
    const snap = store.get(addressKey({ by: "content", hash: "h" })) as PartSnapshot;
    expect(snap?.method).toBe("drop");
  });
});

describe("reduce — floor (summarize)", () => {
  const covered = Array.from({ length: 10 }, (_, i) => pm(`p${i}`, 400, "content")); // 4000 total, turnId a1

  it("summarizes the oldest prefix when per-part drop still exceeds trigger (preflight)", async () => {
    const store = createSnapshotStore({ taskId: "t1" });
    const summarize = async () => ({ content: "SUMMARY", reducedTokens: 10 });
    const res = await replayThenReduce(
      covered.slice(),
      store,
      { shrink: neverShrink.shrink, summarize },
      { budget: bp(100, 50), allowLlmFloor: true },
    );
    // drops alone (~15 tok each ≈ 150) still > trigger 100 → floor summarizes oldest prefix into SUMMARY
    expect(store.latestSummary()?.content).toBe("SUMMARY");
    expect(res.tokensAfter).toBeLessThanOrEqual(100);
    expect(res.exhausted).toBe(false);
    // the summary head replaced the covered prefix (rendered with the Task Context framing header)
    expect((res.parts[0].part as { text: string }).text).toContain("SUMMARY");
  });

  it("does NOT fire the floor at step (preferShrink false) → exhausted, no summary", async () => {
    const store = createSnapshotStore({ taskId: "t1" });
    const summarize = async () => ({ content: "SUMMARY", reducedTokens: 10 });
    const res = await replayThenReduce(
      covered.slice(),
      store,
      { shrink: neverShrink.shrink, summarize },
      { budget: bp(100, 50), allowLlmFloor: false },
    );
    expect(store.latestSummary()).toBeUndefined();
    expect(res.exhausted).toBe(true);
  });

  it("snaps the summarize boundary to a stably-addressed part (coverage is recomputable from raw)", async () => {
    const store = createSnapshotStore({ taskId: "t1" });
    const summarize = async () => ({ content: "S", reducedTokens: 10 });
    // Tail (newest) parts are position-addressed (reasoning); the token boundary would land on one.
    const stable = pm("tc_old", 400, "content"); // older, stably addressed
    const reasoning = (i: number): PartMessage => ({
      address: { by: "position", at: `9:${i}` },
      role: "assistant",
      turnId: "a1",
      tokens: 400,
      part: textPart(`reasoning ${i}`),
    });
    const parts = [stable, reasoning(0), reasoning(1), reasoning(2), reasoning(3), reasoning(4)];
    await replayThenReduce(
      parts,
      store,
      { shrink: neverShrink.shrink, summarize },
      {
        budget: bp(100, 50),
        allowLlmFloor: true,
      },
    );
    // coverage must be the content part's key, not a position key
    expect(store.latestSummary()?.coverage).toBe(addressKey({ by: "content", hash: "tc_old" }));
  });

  it("skips a non-first-occurrence content anchor (dup hash) → snaps to a uniquely-addressed part", async () => {
    const store = createSnapshotStore({ taskId: "t1" });
    const summarize = async () => ({ content: "S", reducedTokens: 10 });
    // Two parts with IDENTICAL ≥300-tok content share one addressKey (c:d). A naive snap-back would
    // pick the LATER twin (idx 2) as the coverage boundary, but applySummary's findIndex(coverage)
    // matches the EARLIER twin (idx 0) → collapses the wrong (shorter) prefix, duplicating idx 1-2.
    // The fix must skip the colliding twin and snap to the unique tool anchor at idx 1 instead.
    const dup = (): PartMessage => ({
      address: { by: "content", hash: "d" },
      role: "assistant",
      turnId: "a1",
      tokens: 400,
      part: textPart("identical body"),
    });
    const tail = (i: number): PartMessage => ({
      address: { by: "position", at: `9:${i}` },
      role: "assistant",
      turnId: "a1",
      tokens: 60,
      part: textPart(`r${i}`),
    });
    const parts = [dup(), pm("t1", 400, "tool"), dup(), tail(0), tail(1)];
    await replayThenReduce(
      parts,
      store,
      { shrink: neverShrink.shrink, summarize },
      { budget: bp(100, 50), allowLlmFloor: true },
    );
    const coverage = store.latestSummary()?.coverage;
    expect(coverage).toBe(addressKey({ by: "tool", toolCallId: "t1" })); // unique anchor, not c:d
    // …and it resolves unambiguously (findIndex, as applySummary does) to exactly that part.
    expect(parts.findIndex((p) => addressKey(p.address) === coverage)).toBe(1);
  });

  it("records the coverage boundary + generation seq for the iterative chain", async () => {
    const store = createSnapshotStore({ taskId: "t1" });
    const summarize = async () => ({ content: "S", reducedTokens: 10 });
    await replayThenReduce(
      covered.slice(),
      store,
      { shrink: neverShrink.shrink, summarize },
      { budget: bp(100, 50), allowLlmFloor: true },
    );
    const summary = store.latestSummary();
    expect(summary?.seq).toBe(0);
    expect(summary?.prevKey).toBe(null);
    expect(summary?.coverage).toMatch(/^c:/); // boundary was a content part
  });

  it("floor can't help (summary not smaller) → falls back to dropping the deferred already-shrunk part", async () => {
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
    // Floor is present (preflight) but the minted summary is NOT smaller than the prefix → floor skips it.
    const bloatSummary = async () => ({ content: "S", reducedTokens: 9999 });
    const res = await replayThenReduce(
      parts,
      store,
      { shrink: neverShrink.shrink, summarize: bloatSummary },
      { budget: bp(1000, 700), allowLlmFloor: true },
    );
    // Instead of returning exhausted (oversized → provider reject), the last-resort sweep drops 'a'.
    expect(res.exhausted).toBe(false);
    const aSnap = store.get(addressKey({ by: "tool", toolCallId: "a" })) as PartSnapshot;
    expect(aSnap.method).toBe("drop"); // llm → upgraded to drop
    expect(store.latestSummary()).toBeUndefined(); // the counterproductive summary was NOT persisted
  });
});

describe("reduce — exhaustion", () => {
  it("all candidates reduced but still > trigger → exhausted", async () => {
    const store = createSnapshotStore({ taskId: "t1" });
    // two content parts; drop leaves ~15 tokens each, but set trigger absurdly low
    const parts = [pm("a", 400, "content"), pm("b", 400, "content")];
    const res = await replayThenReduce(parts, store, neverShrink, { budget: bp(5, 2), allowLlmFloor: false });
    expect(res.exhausted).toBe(true); // even all-pointers exceeds trigger=5
  });
});
