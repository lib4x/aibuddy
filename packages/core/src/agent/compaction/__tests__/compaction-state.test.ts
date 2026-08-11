/**
 * compactor state: real anchor (totalTokens, incl. measured output) + only the increment estimated.
 * Pure in-process state; the anchor (one number) is what survives cross-turn (seedAnchor / anchor()).
 * decision = (prevRealTokens ?? 0) + increment — the gate reads this alone, never a whole-array char estimate.
 */

import type { LanguageModelUsage } from "ai";
import { describe, expect, it } from "vitest";

import { createCompactionState, MAX_INEFFECTIVE_COMPACTIONS } from "../compaction-state";

// observeUsage takes the whole usage; the anchor = inputTokens + outputTokens (output measured, not estimated).
// Helper builds a usage with given prompt / output tokens (undefined inputTokens models a cold miss).
const usage = (inputTokens: number | undefined, outputTokens = 0): LanguageModelUsage => ({
  inputTokens,
  inputTokenDetails: { noCacheTokens: undefined, cacheReadTokens: undefined, cacheWriteTokens: undefined },
  outputTokens,
  outputTokenDetails: { textTokens: undefined, reasoningTokens: undefined },
  totalTokens: undefined,
});

describe("real anchor + increment", () => {
  it("no anchor, nothing seeded → decision = 0 (pure increment, and increment is 0)", () => {
    const s = createCompactionState();
    expect(s.anchor()).toBeNull();
    expect(s.predictedTokens).toBe(0);
  });

  it("anchor = inputTokens + outputTokens (output measured, incl overhead — all real, nothing subtracted)", () => {
    const s = createCompactionState();
    // real full input 100k (overhead lives inside it), output 20k measured; next increment (tool result) est 5k.
    s.observeUsage(usage(100_000, 20_000), 5_000);
    expect(s.anchor()).toBe(120_000); // 100k + 20k — output & overhead both real, no estimate
    expect(s.predictedTokens).toBe(125_000); // 120k(real) + 5k(only the increment estimated)
  });

  it("seedAnchor carries the anchor cross-turn: last turn's real anchor + only the new user input is estimated", () => {
    const s = createCompactionState();
    s.seedAnchor(130_000, 5_000); // persisted real total 130k + this turn's new user input est 5k
    expect(s.predictedTokens).toBe(135_000); // 130k(real anchor) + 5k(user input)
  });

  it("cold (anchor 0) → decision is the pure increment; once observed → real + increment", () => {
    const s = createCompactionState();
    s.seedAnchor(0, 50_000); // cold preflight: anchor 0 + this turn's input est 50k
    expect(s.predictedTokens).toBe(50_000);
    s.observeUsage(usage(60_000, 0), 2_000);
    expect(s.predictedTokens).toBe(62_000); // now really anchored
  });

  it("undefined / zero usage leaves the anchor unchanged (graceful fallback)", () => {
    const s = createCompactionState();
    s.observeUsage(usage(120_000, 0), 3_000);
    expect(s.anchor()).toBe(120_000);
    s.observeUsage(usage(undefined), 9_999);
    s.observeUsage(usage(0), 9_999);
    expect(s.anchor()).toBe(120_000); // held, not reset
    expect(s.predictedTokens).toBe(123_000); // increment also held (120k + 3k)
  });
});

describe("shouldCompact — threshold gate", () => {
  it("decision below trigger → false; at/over → true", () => {
    const s = createCompactionState();
    s.seedAnchor(900, 0); // decision 900
    expect(s.shouldCompact(1000)).toBe(false);
    s.seedAnchor(1000, 0);
    expect(s.shouldCompact(1000)).toBe(true);
    s.seedAnchor(1000, 200); // 1000 + 200 = 1200
    expect(s.shouldCompact(1000)).toBe(true);
  });
});

// recordReduction takes only the post-reduce size; the "before" is the state's own predictedTokens
// (the reduce start), so each test seeds the anchor to the size the reduction started from.
describe("anti-thrash", () => {
  it("two ineffective (<10% saved) in a row → stops compacting even when over trigger", () => {
    const s = createCompactionState();
    s.seedAnchor(2000, 0); // predictedTokens 2000 > trigger 1000 → also the reduce's "before"
    expect(s.shouldCompact(1000)).toBe(true);
    s.recordReduction(1950); // 2.5% saved → ineffective #1
    expect(s.shouldCompact(1000)).toBe(true);
    s.recordReduction(1980); // ~1% → ineffective #2
    expect(s.ineffectiveCount()).toBe(MAX_INEFFECTIVE_COMPACTIONS);
    expect(s.shouldCompact(1000)).toBe(false); // thrash guard trips
  });

  it("no progress (after >= predictedTokens) counts as ineffective", () => {
    const s = createCompactionState();
    s.seedAnchor(2000, 0); // predictedTokens 2000 (over trigger 1000 + the reduce start)
    s.recordReduction(2000); // 0% → ineffective
    s.recordReduction(2100); // negative (grew) → ineffective
    expect(s.shouldCompact(1000)).toBe(false);
  });

  it("an effective compaction (>=10% saved) resets the counter", () => {
    const s = createCompactionState();
    s.seedAnchor(2000, 0);
    s.recordReduction(1950); // ineffective #1
    s.recordReduction(1000); // 50% saved → reset
    expect(s.ineffectiveCount()).toBe(0);
    expect(s.shouldCompact(1000)).toBe(true);
  });

  it("latch only blocks re-compacting UNCHANGED content — new content (predicted grows) re-arms it", () => {
    const s = createCompactionState();
    s.seedAnchor(2000, 0);
    s.recordReduction(1950); // ineffective #1 (last attempt water mark = 2000)
    s.recordReduction(1980); // ineffective #2 → latched
    expect(s.shouldCompact(1000)).toBe(false); // same content → stays latched, no thrash

    // a new step brings a big fresh tool result: predicted 2500 > 2000 * 1.1 (new, reducible content).
    s.observeUsage(usage(2000, 0), 500);
    expect(s.shouldCompact(1000)).toBe(true); // re-armed — the latch must not connect-block new growth

    // if that fresh attempt is ALSO ineffective, it re-latches at the HIGHER water mark (no tight loop).
    s.recordReduction(2480); // ~1% of 2500 → ineffective again, water mark now 2500
    expect(s.shouldCompact(1000)).toBe(false); // held again until predicted grows past 2500 * 1.1
  });
});
