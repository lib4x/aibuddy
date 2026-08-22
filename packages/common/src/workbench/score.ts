/**
 * Opportunity scoring — the ONE implementation shared by the agent (server-side
 * scoring during ingestion) and the UI (radar sort / priority bands). Ported
 * verbatim from the mock's v3.2 model (`lib/opportunity-vm.ts` `scored()`), so
 * agent-computed scores and rendered scores can never diverge.
 *
 * Pure: no IO, no clock. Freshness is a stored input (`Opportunity.freshness`),
 * not derived here — see `freshnessScore()` for the ingestion-time derivation.
 */

import type { Opportunity } from "../types/workbench";

/** v3.2 weights: signal strength 40% · freshness 25% · business fit 35%. */
export const OPPORTUNITY_SCORE_WEIGHTS = {
  signalStrength: 0.4,
  freshness: 0.25,
  fit: 0.35,
} as const;

/**
 * Composite opportunity score (0-100, rounded).
 *
 * **`fitPending` renormalizes over the weights that are actually available.**
 * `fit` needs our own talent-pool / delivery coverage, which isn't wired yet, so
 * ingestion files every opportunity with `fit: 0, fitPending: true`. Scoring that
 * as a genuine zero capped the composite at
 *
 *     90 (strongest signal) × 0.4 + 100 (same-day) × 0.25 = 61
 *
 * — below the P1 threshold of 70, so EVERY opportunity was permanently P2 and the
 * P0 / P1 bands were unreachable. Relative ranking still worked (both inputs scale
 * together), but the displayed 商机分 and the priority bands did not.
 *
 * Renormalizing over the present weights (0.4 + 0.25 = 0.65) makes the score mean
 * "priority given what we know", which is how a 0-100 band is read.
 *
 * TODO(ui): nothing renders `fitPending` yet, so a renormalized score currently
 * looks identical to a fully-measured one. The flag is threaded all the way to the
 * radar VM (`toMockOpp` → `scored`) specifically so a badge such as "匹配待评估"
 * can be added next to the score without touching the scoring path again.
 *
 * Once real fit data exists, pass `fitPending: false` (or omit it) and this becomes
 * the full three-input v3.2 composite with no further change here.
 */
export function scoreOpportunity(
  o: Pick<Opportunity, "signalStrength" | "freshness" | "fit"> & { fitPending?: boolean },
): number {
  const w = OPPORTUNITY_SCORE_WEIGHTS;
  const known = o.signalStrength * w.signalStrength + o.freshness * w.freshness;
  if (o.fitPending) {
    // Divide by the weight actually applied, not by 1 — otherwise an absent
    // measurement silently acts as a zero-score penalty.
    return Math.round(known / (w.signalStrength + w.freshness));
  }
  return Math.round(known + o.fit * w.fit);
}

export type OpportunityPriority = "P0" | "P1" | "P2";

/** Priority band for a composite score. Thresholds mirror the mock board (85 / 70). */
export function opportunityPriority(total: number): OpportunityPriority {
  return total >= 85 ? "P0" : total >= 70 ? "P1" : "P2";
}

/**
 * Derive the 0-100 freshness score from how long ago a signal surfaced.
 * Used at ingestion (S4) to fill `Opportunity.freshness`; kept here so the decay
 * curve lives next to the weights it feeds. `now` is injected to stay pure.
 *
 * Linear decay over a 30-day window: same-day ≈ 100, 30-days-old ≈ 0.
 */
export function freshnessScore(discoveredAt: string, now: number): number {
  const ageMs = now - Date.parse(discoveredAt);
  const windowMs = 30 * 24 * 60 * 60 * 1000;
  const remaining = 1 - ageMs / windowMs;
  return Math.max(0, Math.min(100, Math.round(remaining * 100)));
}
