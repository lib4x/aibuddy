/**
 * Opportunity scoring — the ONE implementation shared by the agent (server-side
 * scoring during ingestion) and the UI (radar sort / priority bands). Ported
 * verbatim from the mock's v3.2 model (`lib/opportunity-vm.ts` `scored()`), so
 * agent-computed scores and rendered scores can never diverge.
 *
 * Pure: no IO, no clock. Freshness is a stored input (`Opportunity.freshness`),
 * not derived here — see `freshnessScore()` for the ingestion-time derivation.
 */

import type { Opportunity, SignalImpact } from "../types/workbench";

/** v3.2 weights: signal strength 40% · freshness 25% · business fit 35%. */
export const OPPORTUNITY_SCORE_WEIGHTS = {
  signalStrength: 0.4,
  freshness: 0.25,
  fit: 0.35,
} as const;

/**
 * Signal impact → base signal-strength score (0-100), the `s` input to scoring.
 * The ONE mapping shared by ingestion (`workbench-service.recordSignal`) and the
 * `record_signal` tool card, so a just-recorded signal's displayed score matches
 * the opportunity the server actually stored.
 */
export const SIGNAL_IMPACT_STRENGTH: Record<SignalImpact, number> = {
  strong: 90,
  medium: 70,
  weak: 45,
  reverse: 30,
};

/**
 * Deliverability prior used when `fit` isn't measured yet. A recruiting opportunity is
 * only as good as our ability to DELIVER candidates, so `fit` (≈ a third of the score)
 * carries real weight. When we haven't matched our talent pool yet, we score it at this
 * neutral-low prior rather than renormalizing it away — that deliberately holds an
 * unqualified opportunity BELOW the P0 band, so macro-signal heat alone (a giant with a
 * vague AI mention) cannot read as "act now". P0 requires real matching candidates.
 */
export const FIT_PRIOR_WHEN_PENDING = 45;

/**
 * Composite opportunity score (0-100, rounded) = hiring depth × freshness × deliverability.
 *
 *   - `signalStrength` — hiring DEPTH (real open roles / stated headcount), set from the
 *     signal's `impact`. Macro news with no concrete hiring files as weak, so it scores low.
 *   - `freshness`     — time decay of the triggering signal.
 *   - `fit`           — OUR deliverability (do we have matching candidates). Until wired,
 *     `fitPending` uses `FIT_PRIOR_WHEN_PENDING`, which caps a not-yet-qualified opportunity
 *     below P0 (deliverability is half the opportunity — an unknown one isn't "立即跟进").
 *
 * Earlier this branch renormalized pending fit over (signal+freshness), which let a strong
 * macro signal reach 90+ on its own — the false positive where a 22000-person giant with
 * 2 open reqs outranked a startup mass-hiring. Using a prior instead makes P0 require BOTH
 * real hiring depth AND real deliverability, which is what a recruiting opportunity is.
 *
 * Once real fit data exists, pass `fitPending: false` (or omit it) for the measured composite.
 */
export function scoreOpportunity(
  o: Pick<Opportunity, "signalStrength" | "freshness" | "fit"> & { fitPending?: boolean },
): number {
  const w = OPPORTUNITY_SCORE_WEIGHTS;
  const fit = o.fitPending ? FIT_PRIOR_WHEN_PENDING : o.fit;
  return Math.round(o.signalStrength * w.signalStrength + o.freshness * w.freshness + fit * w.fit);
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
