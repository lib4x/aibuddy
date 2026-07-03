/**
 * L4 — derive orchestration (restore-first). Uses a FAKE injected `shrink` so the orchestration is
 * tested pure. Guards: restore-then-measure (restore alone can suffice), oldest-first continue to
 * stop, preferShrink vs drop, shrink→drop fallback, exhaustion, and that reductions are stored.
 */

import { describe, expect, it } from "vitest";

import { derive, type DeriveDeps } from "../derive";
import { addressKey, type PartAddress, type PartMessage, type UIPart } from "../part-message";
import { createSnapshotStore, type PartSnapshot } from "../snapshot-store";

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
  (unshrinkable = new Set<string>()): DeriveDeps["shrink"] =>
  async (p) => {
    const id = p.address.by === "tool" ? p.address.toolCallId : "?";
    if (unshrinkable.has(id)) return null;
    const reducedTokens = Math.floor(p.tokens / 2);
    const part = textPart(`shrunk ${id}`);
    return { part, snapshot: { kind: "part", method: "llm", part, rawTokens: p.tokens, reducedTokens } };
  };

const neverShrink: DeriveDeps = { shrink: async () => null };

describe("derive — Phase 1/2 restore then measure", () => {
  it("under trigger after restore → returns immediately, no reduction", async () => {
    const store = createSnapshotStore({ taskId: "t1" });
    const parts = [pm("a", 100), pm("b", 100)];
    const res = await derive(parts, store, neverShrink, { budget: { trigger: 1000, stop: 500 }, preferShrink: false });
    expect(res.exhausted).toBe(false);
    expect(res.tokensAfter).toBe(200);
    expect([...store.parts().keys()]).toEqual([]); // nothing reduced
  });

  it("restore alone can drop under trigger (stored form applied before measuring)", async () => {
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
    const res = await derive(parts, store, neverShrink, { budget: { trigger: 1000, stop: 500 }, preferShrink: false });
    expect(res.tokensAfter).toBe(150); // 50 (restored) + 100
    expect(res.exhausted).toBe(false);
  });
});

describe("derive — Phase 3 continue", () => {
  it("drops oldest-first until ≤ stop (preferShrink=false)", async () => {
    const store = createSnapshotStore({ taskId: "t1" });
    const parts = [pm("a", 400), pm("b", 400), pm("c", 400)]; // 1200 total
    const res = await derive(parts, store, neverShrink, { budget: { trigger: 1000, stop: 700 }, preferShrink: false });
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
    const res = await derive(
      parts,
      store,
      { shrink: fakeShrink() },
      { budget: { trigger: 1000, stop: 700 }, preferShrink: true },
    );
    const aSnap = store.get(addressKey({ by: "tool", toolCallId: "a" })) as PartSnapshot;
    expect(aSnap?.method).toBe("llm"); // shrunk, not dropped
    expect(res.exhausted).toBe(false);
  });

  it("shrink→drop fallback: preferShrink but shrink returns null → drops that part", async () => {
    const store = createSnapshotStore({ taskId: "t1" });
    const parts = [pm("a", 5000)]; // one huge part, unshrinkable
    const res = await derive(
      parts,
      store,
      { shrink: fakeShrink(new Set(["a"])) },
      {
        budget: { trigger: 1000, stop: 700 },
        preferShrink: true,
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
    const res = await derive([positional], store, neverShrink, {
      budget: { trigger: 1000, stop: 700 },
      preferShrink: false,
    });
    expect(res.exhausted).toBe(true); // can't reduce a position part → still over trigger
    expect([...store.parts().keys()]).toEqual([]);
  });
});

describe("derive — only the new increment is reduced (skip already-stored parts)", () => {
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
    const spyShrink: DeriveDeps["shrink"] = async (p) => {
      shrinkCalls.push(p.address.by === "tool" ? p.address.toolCallId : "?");
      return null;
    };
    const parts = [pm("a", 5000), pm("b", 5000)]; // restore shrinks 'a' → 30
    // advanceSummary present → floor available → already-shrunk 'a' is left for the summary.
    await derive(
      parts,
      store,
      { shrink: spyShrink, advanceSummary: async () => ({ content: "S", reducedTokens: 10 }) },
      {
        budget: { trigger: 1000, stop: 700 },
        preferShrink: true,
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
    const parts = [pm("a", 2000)]; // restore applies the 2000-token shrunk form
    const res = await derive(parts, store, neverShrink, { budget: { trigger: 1000, stop: 700 }, preferShrink: false });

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
    const res = await derive(parts, store, neverShrink, { budget: { trigger: 1000, stop: 700 }, preferShrink: false });
    expect(res.exhausted).toBe(false); // 12 ≤ trigger anyway; terminal 'a' untouched
    const aSnap = store.get(addressKey({ by: "tool", toolCallId: "a" })) as PartSnapshot;
    expect(aSnap.reducedTokens).toBe(12); // unchanged
  });
});

describe("derive — coupled parts (signed-reasoning turn) are never dropped", () => {
  const coupledTool = (id: string, tokens: number): PartMessage => ({ ...pm(id, tokens, "tool"), coupled: true });

  it("does not drop a coupled tool part (would orphan the thinking signature) → left raw", async () => {
    const store = createSnapshotStore({ taskId: "t1" });
    const parts = [coupledTool("a", 5000)]; // over budget, but coupled + no shrink (step)
    const res = await derive(parts, store, neverShrink, { budget: { trigger: 1000, stop: 700 }, preferShrink: false });
    expect([...store.parts().keys()]).toEqual([]); // not dropped
    expect(res.exhausted).toBe(true); // left raw → still over (correct: better than a 400)
  });

  it("drops a non-coupled tool part as usual", async () => {
    const store = createSnapshotStore({ taskId: "t1" });
    const parts = [pm("a", 5000)]; // not coupled
    await derive(parts, store, neverShrink, { budget: { trigger: 1000, stop: 700 }, preferShrink: false });
    const aSnap = store.get(addressKey({ by: "tool", toolCallId: "a" })) as PartSnapshot;
    expect(aSnap?.method).toBe("drop");
  });
});

describe("derive — content candidacy depends on recoverability (turnId)", () => {
  it("content WITHOUT turnId (step / in-flight) is not a candidate → left raw", async () => {
    const store = createSnapshotStore({ taskId: "t1" });
    const orphan: PartMessage = {
      address: { by: "content", hash: "h" },
      role: "assistant",
      turnId: null,
      tokens: 5000,
      part: textPart("huge in-flight text"),
    };
    const res = await derive([orphan], store, neverShrink, {
      budget: { trigger: 1000, stop: 700 },
      preferShrink: false,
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
    await derive([content], store, neverShrink, { budget: { trigger: 1000, stop: 700 }, preferShrink: false });
    const snap = store.get(addressKey({ by: "content", hash: "h" })) as PartSnapshot;
    expect(snap?.method).toBe("drop");
  });
});

describe("derive — floor (advanceSummary)", () => {
  const covered = Array.from({ length: 10 }, (_, i) => pm(`p${i}`, 400, "content")); // 4000 total, turnId a1

  it("summarizes the oldest prefix when per-part drop still exceeds trigger (preflight)", async () => {
    const store = createSnapshotStore({ taskId: "t1" });
    const advanceSummary = async () => ({ content: "SUMMARY", reducedTokens: 10 });
    const res = await derive(
      covered.slice(),
      store,
      { shrink: neverShrink.shrink, advanceSummary },
      { budget: { trigger: 100, stop: 50 }, preferShrink: true },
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
    const advanceSummary = async () => ({ content: "SUMMARY", reducedTokens: 10 });
    const res = await derive(
      covered.slice(),
      store,
      { shrink: neverShrink.shrink, advanceSummary },
      { budget: { trigger: 100, stop: 50 }, preferShrink: false },
    );
    expect(store.latestSummary()).toBeUndefined();
    expect(res.exhausted).toBe(true);
  });

  it("snaps the summarize boundary to a stably-addressed part (coverage is recomputable from raw)", async () => {
    const store = createSnapshotStore({ taskId: "t1" });
    const advanceSummary = async () => ({ content: "S", reducedTokens: 10 });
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
    await derive(
      parts,
      store,
      { shrink: neverShrink.shrink, advanceSummary },
      {
        budget: { trigger: 100, stop: 50 },
        preferShrink: true,
      },
    );
    // coverage must be the content part's key, not a position key
    expect(store.latestSummary()?.coverage).toBe(addressKey({ by: "content", hash: "tc_old" }));
  });

  it("skips a non-first-occurrence content anchor (dup hash) → snaps to a uniquely-addressed part", async () => {
    const store = createSnapshotStore({ taskId: "t1" });
    const advanceSummary = async () => ({ content: "S", reducedTokens: 10 });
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
    await derive(
      parts,
      store,
      { shrink: neverShrink.shrink, advanceSummary },
      { budget: { trigger: 100, stop: 50 }, preferShrink: true },
    );
    const coverage = store.latestSummary()?.coverage;
    expect(coverage).toBe(addressKey({ by: "tool", toolCallId: "t1" })); // unique anchor, not c:d
    // …and it resolves unambiguously (findIndex, as applySummary does) to exactly that part.
    expect(parts.findIndex((p) => addressKey(p.address) === coverage)).toBe(1);
  });

  it("records the coverage boundary + generation seq for the iterative chain", async () => {
    const store = createSnapshotStore({ taskId: "t1" });
    const advanceSummary = async () => ({ content: "S", reducedTokens: 10 });
    await derive(
      covered.slice(),
      store,
      { shrink: neverShrink.shrink, advanceSummary },
      { budget: { trigger: 100, stop: 50 }, preferShrink: true },
    );
    const summary = store.latestSummary();
    expect(summary?.seq).toBe(0);
    expect(summary?.prevKey).toBe(null);
    expect(summary?.coverage).toMatch(/^c:/); // boundary was a content part
  });
});

describe("derive — exhaustion", () => {
  it("all candidates reduced but still > trigger → exhausted", async () => {
    const store = createSnapshotStore({ taskId: "t1" });
    // two content parts; drop leaves ~15 tokens each, but set trigger absurdly low
    const parts = [pm("a", 400, "content"), pm("b", 400, "content")];
    const res = await derive(parts, store, neverShrink, { budget: { trigger: 5, stop: 2 }, preferShrink: false });
    expect(res.exhausted).toBe(true); // even all-pointers exceeds trigger=5
  });
});
