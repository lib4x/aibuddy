import { describe, expect, it } from "vitest";

import {
  OPPORTUNITY_SCORE_WEIGHTS,
  freshnessScore,
  opportunityPriority,
  scoreOpportunity,
} from "@aibuddy/common";

/**
 * Guards the `fitPending` renormalization.
 *
 * The bug these tests lock down: ingestion files every opportunity with
 * `fit: 0, fitPending: true` (our talent-pool data isn't wired yet). Scoring that
 * zero as a real measurement capped the composite at 61, which is below the P1
 * threshold of 70 — so every opportunity was permanently P2 and the P0/P1 bands
 * were unreachable dead code.
 */
describe("scoreOpportunity", () => {
  it("uses the full v3.2 composite when fit is known", () => {
    // 80×0.4 + 60×0.25 + 100×0.35 = 32 + 15 + 35 = 82
    expect(scoreOpportunity({ signalStrength: 80, freshness: 60, fit: 100 })).toBe(82);
  });

  it("treats a missing fitPending flag as 'fit is real'", () => {
    // Back-compat: existing callers that never pass the flag keep old behavior.
    expect(scoreOpportunity({ signalStrength: 100, freshness: 100, fit: 0 })).toBe(65);
  });

  it("renormalizes over the available weights when fit is pending", () => {
    // (100×0.4 + 100×0.25) / 0.65 = 100 — a perfect signal is not punished
    // for a measurement we simply haven't taken.
    expect(scoreOpportunity({ signalStrength: 100, freshness: 100, fit: 0, fitPending: true })).toBe(100);
  });

  it("ignores whatever fit value is carried when pending", () => {
    const pending = { signalStrength: 90, freshness: 80, fitPending: true };
    expect(scoreOpportunity({ ...pending, fit: 0 })).toBe(scoreOpportunity({ ...pending, fit: 99 }));
  });

  it("preserves relative ranking (renormalization is monotonic)", () => {
    const weaker = scoreOpportunity({ signalStrength: 45, freshness: 50, fit: 0, fitPending: true });
    const stronger = scoreOpportunity({ signalStrength: 90, freshness: 100, fit: 0, fitPending: true });
    expect(stronger).toBeGreaterThan(weaker);
  });

  it("keeps the score inside 0-100", () => {
    expect(scoreOpportunity({ signalStrength: 0, freshness: 0, fit: 0, fitPending: true })).toBe(0);
    expect(scoreOpportunity({ signalStrength: 100, freshness: 100, fit: 100 })).toBe(100);
  });

  it("weights still sum to 1 (renormalization must not be hiding a drift)", () => {
    const w = OPPORTUNITY_SCORE_WEIGHTS;
    expect(w.signalStrength + w.freshness + w.fit).toBeCloseTo(1);
  });
});

describe("priority bands with pending fit", () => {
  /** Mirrors ingestion: IMPACT_STRENGTH.strong = 90, same-day freshness = 100. */
  const strongestPossible = { signalStrength: 90, freshness: 100, fit: 0, fitPending: true as const };

  it("the strongest same-day signal was stuck at P2 before the fix", () => {
    // The old maths, spelled out so the regression is unmistakable.
    const oldTotal = Math.round(90 * 0.4 + 100 * 0.25 + 0 * 0.35);
    expect(oldTotal).toBe(61);
    expect(opportunityPriority(oldTotal)).toBe("P2");
  });

  it("now reaches P0", () => {
    const total = scoreOpportunity(strongestPossible);
    expect(total).toBe(94);
    expect(opportunityPriority(total)).toBe("P0");
  });

  it("a weak stale signal stays P2", () => {
    // weak impact 45, ~2 weeks old
    const total = scoreOpportunity({ signalStrength: 45, freshness: 50, fit: 0, fitPending: true });
    expect(opportunityPriority(total)).toBe("P2");
  });

  it("all three bands are reachable with pending fit", () => {
    const bands = new Set(
      [
        { signalStrength: 90, freshness: 100 },
        { signalStrength: 70, freshness: 75 },
        { signalStrength: 45, freshness: 40 },
      ].map((base) => opportunityPriority(scoreOpportunity({ ...base, fit: 0, fitPending: true }))),
    );
    expect(bands).toEqual(new Set(["P0", "P1", "P2"]));
  });
});

describe("freshnessScore", () => {
  const now = Date.parse("2026-08-20T12:00:00Z");

  it("scores a same-moment signal at 100", () => {
    expect(freshnessScore("2026-08-20T12:00:00Z", now)).toBe(100);
  });

  it("decays linearly to 0 across the 30-day window", () => {
    expect(freshnessScore("2026-08-05T12:00:00Z", now)).toBe(50);
    expect(freshnessScore("2026-07-21T12:00:00Z", now)).toBe(0);
  });

  it("clamps rather than going negative for older signals", () => {
    expect(freshnessScore("2026-01-01T00:00:00Z", now)).toBe(0);
  });
});
