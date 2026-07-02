/**
 * L5 — compactor state: two IN-PROCESS, NOT-persisted mechanisms shared across a turn's checkpoints
 * (a fresh process/turn starts clean — intended; re-evaluate from scratch each turn).
 *
 * 1. **Real-anchored token estimate (calibration offset).** The gate must answer "is the context
 *    over trigger?" as accurately as possible. Estimating the WHOLE message array each call lets
 *    error accumulate with conversation length. Instead we anchor on the provider's REAL prompt
 *    tokens from the last step and estimate only the NEW increment (tool output at step / user input
 *    at turn) — Hermes §1.2 "real usage first, rough as fallback".
 *
 *    Mechanism: after we send a checkpoint we record its message-token ESTIMATE (`recordSentEstimate`);
 *    when the step's real usage lands (`observeUsage`) we set
 *        offset = realMessageTokens − lastSentEstimate            (realMessageTokens = inputTokens − overhead)
 *    and every later decision uses `estimate + offset`. Because the bulk (old, unchanged parts) is
 *    estimated deterministically and identically each turn, its error is constant and the offset
 *    cancels it exactly — leaving only the fresh increment as pure estimate. Algebraically, with
 *    `E = sentEstimate + Δ` (Δ = the new growth), `E + offset = realMessageTokens + Δ`: real anchor +
 *    delta estimate. No provider usage yet (cold start / disconnect) → offset 0 → pure estimate.
 *
 * 2. **Anti-thrash.** Two ineffective compactions in a row (<10% saved each, or no progress) stop
 *    further attempts, so we don't loop "compact → save nothing → compact". Only an EFFECTIVE
 *    compaction resets the counter.
 *
 * Pure state, no IO. Decisions (what/how-far) live in `derive`; this only calibrates the gating
 * number and remembers effectiveness.
 */

/** Two ineffective compactions in a row → stop trying. */
export const MAX_INEFFECTIVE_COMPACTIONS = 2;
/** Savings below this fraction counts the compaction as ineffective. */
export const INEFFECTIVE_SAVINGS_RATIO = 0.1;

export interface CompactorStateOptions {
  /**
   * The fixed prompt overhead (instructions + tools) in tokens, subtracted from the provider's real
   * `inputTokens` to recover the MESSAGE-token count (the space the trigger/estimate work in). 0 in
   * isolated paths / tests → the offset is simply never usefully calibrated (stays ~0).
   */
  overheadTokens?: number;
}

export interface CompactorState {
  /**
   * Record the message-token estimate of the checkpoint we just produced (what gets sent). Paired
   * with the next `observeUsage` to recompute the calibration offset. Called on every checkpoint,
   * compacted or restore-only — both are "what we sent".
   */
  recordSentEstimate(estimate: number): void;
  /**
   * Feed the provider's REAL prompt tokens (`usage.inputTokens`, cache-inclusive total) from the
   * last step's response. Recomputes the calibration offset against the last recorded sent estimate.
   */
  observeUsage(realInputTokens: number | undefined): void;
  /**
   * Seed the calibration offset at turn start (preflight) from the prior turn's persisted value, so
   * the first (preflight) decision anchors on the last turn's real usage + only the new user input
   * is estimated — the turn-boundary form of "real anchor + delta". A cold setter: call once at
   * preflight, before any step's `observeUsage` refines it within the turn.
   */
  seedOffset(offset: number): void;
  /** The message-token count to gate on: raw estimate + real-anchored calibration offset. */
  tokensForDecision(estimate: number): number;
  /** Gate: at/over trigger AND not thrashing (< 2 ineffective in a row). */
  shouldCompact(tokens: number, trigger: number): boolean;
  /** Record a compaction's effectiveness. `after >= before` (no progress) counts as ineffective. */
  recordResult(tokensBefore: number, tokensAfter: number): void;
  /** Consecutive ineffective count — for logging/telemetry. */
  ineffectiveCount(): number;
  /** Current calibration offset (real − estimate) — for logging/telemetry. */
  calibrationOffset(): number;
}

export function createCompactorState(opts: CompactorStateOptions = {}): CompactorState {
  const overheadTokens = opts.overheadTokens ?? 0;
  let offset = 0; // (realMessageTokens − sentEstimate) from the last real observation; 0 until one lands
  let lastSentEstimate: number | null = null;
  let ineffective = 0;

  return {
    recordSentEstimate(estimate) {
      lastSentEstimate = estimate;
    },

    observeUsage(realInputTokens) {
      if (realInputTokens == null || realInputTokens <= 0 || lastSentEstimate === null) return;
      const realMessageTokens = realInputTokens - overheadTokens;
      offset = realMessageTokens - lastSentEstimate;
    },

    seedOffset(seed) {
      offset = seed;
    },

    tokensForDecision(estimate) {
      return Math.max(0, estimate + offset);
    },

    shouldCompact(tokens, trigger) {
      if (tokens < trigger) return false;
      if (ineffective >= MAX_INEFFECTIVE_COMPACTIONS) return false;
      return true;
    },

    recordResult(tokensBefore, tokensAfter) {
      const savings = tokensBefore > 0 ? (tokensBefore - tokensAfter) / tokensBefore : 0;
      if (savings < INEFFECTIVE_SAVINGS_RATIO) ineffective += 1;
      else ineffective = 0; // effective → reset
    },

    ineffectiveCount() {
      return ineffective;
    },

    calibrationOffset() {
      return offset;
    },
  };
}
