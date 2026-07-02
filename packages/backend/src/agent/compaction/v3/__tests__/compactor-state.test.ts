/**
 * L5 — compactor state: real-anchored calibration offset + anti-thrash. Pure in-process state.
 */

import { describe, expect, it } from "vitest";

import { createCompactorState, MAX_INEFFECTIVE_COMPACTIONS } from "../compactor-state";

describe("calibration offset (real-anchored estimate)", () => {
  it("no real usage yet → offset 0 → decision is the raw estimate", () => {
    const s = createCompactorState({ overheadTokens: 0 });
    expect(s.tokensForDecision(80_000)).toBe(80_000);
    expect(s.calibrationOffset()).toBe(0);
  });

  it("observeUsage before any recorded sent estimate → no-op (nothing to calibrate against)", () => {
    const s = createCompactorState({ overheadTokens: 5_000 });
    s.observeUsage(120_000);
    expect(s.calibrationOffset()).toBe(0);
    expect(s.tokensForDecision(80_000)).toBe(80_000);
  });

  it("offset = realMessageTokens − lastSentEstimate (overhead backed out)", () => {
    const s = createCompactorState({ overheadTokens: 10_000 });
    s.recordSentEstimate(90_000); // we estimated the sent messages at 90k
    s.observeUsage(115_000); // real prompt = 115k incl 10k overhead → 105k real messages
    expect(s.calibrationOffset()).toBe(105_000 - 90_000); // +15k (we under-estimated)
    // a later decision adds the offset to the fresh estimate
    expect(s.tokensForDecision(90_000)).toBe(105_000);
  });

  it("realizes real-anchor + delta: bulk error cancels, only the new increment is pure estimate", () => {
    const s = createCompactorState({ overheadTokens: 0 });
    // Step 1: sent estimate S=100k; real messages 130k → offset +30k (estimator under-counts by 30k).
    s.recordSentEstimate(100_000);
    s.observeUsage(130_000);
    // Step 2: restored = step-1 content (est 100k, SAME) + new tool output Δ (est 5k) → E=105k.
    // decision = E + offset = 105k + 30k = 130k(real anchor) + 5k(delta) = 135k. NOT a re-estimate of all.
    expect(s.tokensForDecision(105_000)).toBe(135_000);
  });

  it("negative offset when the estimator OVER-counts (real < estimate)", () => {
    const s = createCompactorState({ overheadTokens: 0 });
    s.recordSentEstimate(100_000);
    s.observeUsage(80_000); // real messages 80k < 100k estimate
    expect(s.calibrationOffset()).toBe(-20_000);
    expect(s.tokensForDecision(100_000)).toBe(80_000);
    expect(s.tokensForDecision(10_000)).toBe(0); // clamped at 0, never negative
  });

  it("undefined / zero usage leaves the offset unchanged (graceful fallback)", () => {
    const s = createCompactorState({ overheadTokens: 0 });
    s.recordSentEstimate(100_000);
    s.observeUsage(120_000);
    expect(s.calibrationOffset()).toBe(20_000);
    s.observeUsage(undefined);
    s.observeUsage(0);
    expect(s.calibrationOffset()).toBe(20_000); // held, not reset
  });
});

describe("shouldCompact — threshold gate", () => {
  it("below trigger → false; at/over → true", () => {
    const s = createCompactorState();
    expect(s.shouldCompact(900, 1000)).toBe(false);
    expect(s.shouldCompact(1000, 1000)).toBe(true);
    expect(s.shouldCompact(1200, 1000)).toBe(true);
  });
});

describe("anti-thrash", () => {
  it("two ineffective (<10% saved) in a row → stops compacting even when over trigger", () => {
    const s = createCompactorState();
    expect(s.shouldCompact(2000, 1000)).toBe(true);
    s.recordResult(2000, 1950); // 2.5% saved → ineffective #1
    expect(s.shouldCompact(2000, 1000)).toBe(true);
    s.recordResult(2000, 1980); // ~1% → ineffective #2
    expect(s.ineffectiveCount()).toBe(MAX_INEFFECTIVE_COMPACTIONS);
    expect(s.shouldCompact(2000, 1000)).toBe(false); // thrash guard trips
  });

  it("no progress (after >= before) counts as ineffective", () => {
    const s = createCompactorState();
    s.recordResult(2000, 2000); // 0% → ineffective
    s.recordResult(2000, 2100); // negative → ineffective
    expect(s.shouldCompact(5000, 1000)).toBe(false);
  });

  it("an effective compaction (>=10% saved) resets the counter", () => {
    const s = createCompactorState();
    s.recordResult(2000, 1950); // ineffective #1
    s.recordResult(2000, 1000); // 50% saved → reset
    expect(s.ineffectiveCount()).toBe(0);
    expect(s.shouldCompact(2000, 1000)).toBe(true);
  });
});
