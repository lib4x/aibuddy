/**
 * Cost computation — the single source of truth for turning token usage into a monetary amount,
 * using the project's OWN model pricing (not a third-party catalog). Pure; shared by client
 * display and (future) server-side persistence so every surface reports the same number.
 *
 * Currency-agnostic: amounts come out in whatever currency the `pricing` is denominated in
 * (the `model` table stores bare numbers). Formatting/currency is a display concern, decided by
 * the caller — this layer never assumes USD.
 *
 * Pricing convention: prices are per 1,000,000 tokens (matches the `model` table + admin UI).
 * Token accounting (Anthropic-style, as the AI SDK reports it):
 *   - inputTokens      = fresh (uncached) input; EXCLUDES cache read/write
 *   - outputTokens     = output, INCLUDING reasoning tokens (reasoning is output-priced)
 *   - cacheReadTokens  = cache hits (cheap)     — default price 0.1× input
 *   - cacheWriteTokens = cache creation (dear)  — default price 1.25× input
 * Because the categories are disjoint, summing their costs never double-counts.
 */

const PER_MILLION = 1_000_000;
const DEFAULT_CACHE_READ_MULTIPLIER = 0.1;
const DEFAULT_CACHE_WRITE_MULTIPLIER = 1.25;

export interface CostUsage {
  inputTokens?: number;
  outputTokens?: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
}

export interface ModelPricing {
  /** Price per 1M input tokens (currency = the pricing's own denomination). */
  inputPrice: number;
  /** Price per 1M output tokens. */
  outputPrice: number;
  /** Price per 1M cache-read tokens; defaults to 0.1× inputPrice when unset. */
  cacheReadPrice?: number;
  /** Price per 1M cache-write (creation) tokens; defaults to 1.25× inputPrice when unset. */
  cacheWritePrice?: number;
}

/** Monetary amounts, in the currency of the pricing (not assumed to be USD). */
export interface CostBreakdown {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  total: number;
}

export function computeCost(usage: CostUsage, pricing: ModelPricing): CostBreakdown {
  const cacheReadPrice = pricing.cacheReadPrice ?? pricing.inputPrice * DEFAULT_CACHE_READ_MULTIPLIER;
  const cacheWritePrice = pricing.cacheWritePrice ?? pricing.inputPrice * DEFAULT_CACHE_WRITE_MULTIPLIER;

  const input = ((usage.inputTokens ?? 0) * pricing.inputPrice) / PER_MILLION;
  const output = ((usage.outputTokens ?? 0) * pricing.outputPrice) / PER_MILLION;
  const cacheRead = ((usage.cacheReadTokens ?? 0) * cacheReadPrice) / PER_MILLION;
  const cacheWrite = ((usage.cacheWriteTokens ?? 0) * cacheWritePrice) / PER_MILLION;

  return {
    input,
    output,
    cacheRead,
    cacheWrite,
    total: input + output + cacheRead + cacheWrite,
  };
}

/**
 * Whole credits for a monetary `cost`, rounding up. `creditValue` is the money one
 * credit is worth (same currency/denomination as `cost`).
 *
 * Aggregate a whole turn's cost BEFORE calling — rounding per sub-item (per step or
 * per model) would over-charge, since each fragment rounds up independently.
 */
export function creditsForCost(cost: number, creditValue: number): number {
  if (cost <= 0 || creditValue <= 0) return 0;
  return Math.ceil(cost / creditValue);
}
