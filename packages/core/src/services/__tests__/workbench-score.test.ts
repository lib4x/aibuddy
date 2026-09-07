import { describe, expect, it } from "vitest";

import { freshnessScore, OPPORTUNITY_SCORE_WEIGHTS, opportunityPriority, scoreOpportunity } from "@aibuddy/common";

/**
 * The opportunity score is hiring depth × freshness × deliverability. Deliverability
 * (`fit`) is ~a third of the weight; until our talent-pool match is wired, ingestion
 * files `fit: 0, fitPending: true` and scoring substitutes a neutral-low prior. These
 * tests lock the intent: macro-signal heat alone (a giant with a vague hiring mention)
 * must NOT reach P0 — P0 requires both real hiring depth AND real matching candidates.
 */
describe("scoreOpportunity", () => {
  it("uses the full composite when deliverability (fit) is known", () => {
    // 80×0.4 + 60×0.25 + 100×0.35 = 32 + 15 + 35 = 82
    expect(scoreOpportunity({ signalStrength: 80, freshness: 60, fit: 100 })).toBe(82);
  });

  it("treats a missing fitPending flag as 'fit is real'", () => {
    // Back-compat: callers that never pass the flag keep the measured composite.
    expect(scoreOpportunity({ signalStrength: 100, freshness: 100, fit: 0 })).toBe(65);
  });

  it("substitutes the deliverability prior when fit is pending", () => {
    // 100×0.4 + 100×0.25 + 45(prior)×0.35 = 40 + 25 + 15.75 = 80.75 → 81
    expect(scoreOpportunity({ signalStrength: 100, freshness: 100, fit: 0, fitPending: true })).toBe(81);
  });

  it("ignores whatever fit value is carried when pending (the prior wins)", () => {
    const pending = { signalStrength: 90, freshness: 80, fitPending: true } as const;
    expect(scoreOpportunity({ ...pending, fit: 0 })).toBe(scoreOpportunity({ ...pending, fit: 99 }));
  });

  it("preserves relative ranking", () => {
    const weaker = scoreOpportunity({ signalStrength: 45, freshness: 50, fit: 0, fitPending: true });
    const stronger = scoreOpportunity({ signalStrength: 90, freshness: 100, fit: 0, fitPending: true });
    expect(stronger).toBeGreaterThan(weaker);
  });

  it("keeps the score inside 0-100", () => {
    expect(scoreOpportunity({ signalStrength: 0, freshness: 0, fit: 0 })).toBe(0);
    expect(scoreOpportunity({ signalStrength: 100, freshness: 100, fit: 100 })).toBe(100);
  });

  it("weights sum to 1", () => {
    const w = OPPORTUNITY_SCORE_WEIGHTS;
    expect(w.signalStrength + w.freshness + w.fit).toBeCloseTo(1);
  });
});

describe("priority bands — P0 requires real deliverability", () => {
  it("the strongest same-day signal with UNKNOWN deliverability caps at P1, not P0", () => {
    // 90×0.4 + 100×0.25 + 45(prior)×0.35 = 36 + 25 + 15.75 = 76.75 → 77 → P1 (尽快跟进)
    const total = scoreOpportunity({ signalStrength: 90, freshness: 100, fit: 0, fitPending: true });
    expect(total).toBe(77);
    expect(opportunityPriority(total)).toBe("P1");
  });

  it("reaches P0 only when real matching candidates exist", () => {
    // strong hiring + fresh + real fit 90 → 36 + 25 + 31.5 = 92.5 → 93 → P0 (立即跟进)
    const total = scoreOpportunity({ signalStrength: 90, freshness: 100, fit: 90 });
    expect(total).toBe(93);
    expect(opportunityPriority(total)).toBe("P0");
  });

  it("a weak macro signal (financing / annual-report with no roles) stays P2 even when fresh", () => {
    // weak impact 45, same-day, deliverability pending → 18 + 25 + 15.75 = 58.75 → 59 → P2
    const total = scoreOpportunity({ signalStrength: 45, freshness: 100, fit: 0, fitPending: true });
    expect(opportunityPriority(total)).toBe("P2");
  });

  it("pending-fit opportunities never reach P0 — deliverability is half the opportunity", () => {
    const bands = [
      { signalStrength: 90, freshness: 100 },
      { signalStrength: 70, freshness: 75 },
      { signalStrength: 45, freshness: 40 },
    ].map((b) => opportunityPriority(scoreOpportunity({ ...b, fit: 0, fitPending: true })));
    expect(bands).not.toContain("P0");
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
