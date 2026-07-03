/**
 * L6 — `compact`: the single checkpoint operation, assembling L1–L5.
 *
 *   reconstruct (L1) → restore (L3) → [sentinel/anti-thrash gate, L5] → continue (L4) → project (L1)
 *
 * Both checkpoints call this; they differ only in `source` (UIMessage at preflight / ModelMessage
 * at step) and `preferShrink` (preflight true → mint for gist; step false → drop, no mid-turn LLM).
 *
 * The calibration/anti-thrash gate sits between restore and continue: restore always runs (apply
 * stored forms → true size), but we only run the continue phase if the state says so — skipping when
 * the real-anchored estimate (raw + calibration offset) is under trigger, or on anti-thrash.
 *
 * `shrink` and `advanceSummary` (the FLOOR) are INJECTED (deps-coupled — the tool's compactor /
 * `ToolCompactor` and the summarize LLM); both are built at engine construction (`createToolShrink` /
 * `createSummarizer`) and threaded in.
 */

import type { ModelMessage } from "ai";

import type { ZapvolUIMessage } from "@zapvol/common";

import type { CompactorState } from "./compactor-state";
import { continueToBudget, type DeriveBudget, type DeriveDeps } from "./derive";
import { restore, stripHistoricalMedia } from "./levers";
import type { PartMessage } from "./part-message";
import { projectToModelMessages, reconstructFromModelMessages, reconstructFromUIMessages } from "./reconstruct";
import { CALIBRATION_KEY, type SnapshotStore } from "./snapshot-store";

/** Where the parts come from: raw history (preflight) or the SDK's in-loop messages (step). */
export type CompactSource = { kind: "ui"; messages: ZapvolUIMessage[] } | { kind: "model"; messages: ModelMessage[] };

export interface CompactParams {
  source: CompactSource;
  store: SnapshotStore;
  state: CompactorState;
  /** Deps-coupled reduce lever (injected). null → not shrinkable, falls back to drop. */
  shrink: DeriveDeps["shrink"];
  /** Optional deps-coupled FLOOR lever (preflight only). Absent → no summarize; exhaustion escalates. */
  advanceSummary?: DeriveDeps["advanceSummary"];
  budget: DeriveBudget;
  /** Preflight true (mint for gist); step false (drop, no mid-turn LLM). */
  preferShrink: boolean;
  /**
   * Preflight only: seed the compactor state's calibration offset from the prior turn's persisted
   * value (cross-turn "real anchor + delta"). Omit/false at step — within-turn `observeUsage` owns
   * the offset there, and re-seeding would clobber the fresh calibration.
   */
  seedCalibration?: boolean;
}

export interface CompactOutcome {
  modelMessages: ModelMessage[];
  /** Did the continue phase run (vs restore-only)? */
  compacted: boolean;
  /** Continue ran but couldn't get under trigger — caller escalates. */
  exhausted: boolean;
  /** Estimated tokens of the returned messages (post-restore, post-continue). */
  tokensAfter: number;
}

const tokensOf = (parts: readonly PartMessage[]): number => parts.reduce((sum, pm) => sum + pm.tokens, 0);

export async function compact(params: CompactParams): Promise<CompactOutcome> {
  const { source, store, state, shrink, advanceSummary, budget, preferShrink, seedCalibration } = params;

  await store.load(); // warm the cache for restore (no-op without a repo)

  // Preflight only: seed the offset from the prior turn's persisted calibration → the first decision
  // anchors on last turn's real usage instead of a cold full estimate (turn-boundary "real + delta").
  if (seedCalibration) {
    const cal = store.get(CALIBRATION_KEY);
    if (cal?.kind === "calibration") state.seedOffset(cal.offset);
  }

  const parts =
    source.kind === "ui" ? reconstructFromUIMessages(source.messages) : reconstructFromModelMessages(source.messages);

  // Unconditional, free pre-pass: strip re-sent historical media (images + inline files) to a
  // placeholder (layer-4). Runs before restore/measure so the true size reflects the drop. No-op at
  // step (turnId all null).
  const demediated = stripHistoricalMedia(parts);

  // Phase 1 — RESTORE (always): apply stored forms → the true current size.
  const restored = restore(demediated, store);
  const estimate = tokensOf(restored);

  // Gate — real-anchored decision (estimate + calibration offset) + anti-thrash.
  // NOTE on exhaustion: this path returns `exhausted: false` even when anti-thrash gated off a
  // still-over-budget step. That is deliberate — anti-thrash means "≥2 compactions saved ~nothing,
  // reducing further is futile", so proactively throwing ContextLengthError would just re-enter the
  // same futile loop. `trigger` sits BELOW the real window (hysteresis), so over-trigger-under-window
  // proceeds fine; a genuinely over-WINDOW stuck step is caught reactively by the provider reject
  // (Hermes layer-5) → ContextLengthError → error-recovery, which is the intended backstop.
  if (!state.shouldCompact(state.tokensForDecision(estimate), budget.trigger)) {
    // Restore-only is still "what we send" → record its estimate so the next step's real usage
    // calibrates against it (the offset must track the actually-sent size, compacted or not).
    state.recordSentEstimate(estimate);
    return {
      modelMessages: await projectToModelMessages(restored),
      compacted: false,
      exhausted: false,
      tokensAfter: estimate,
    };
  }

  // Phases 2-3 (+ floor) — CONTINUE toward budget, using the SAME real-usage calibration as the gate
  // (so the reduction targets the real size, not the raw estimate — else detection would be toothless).
  const result = await continueToBudget(
    restored,
    store,
    { shrink, advanceSummary },
    {
      budget,
      preferShrink,
      tokenOffset: state.calibrationOffset(),
    },
  );
  state.recordResult(estimate, result.tokensAfter); // anti-thrash effectiveness
  // Record the post-compaction size we're about to send; onStepEnd's real usage recalibrates the
  // offset against it, so next step's decision = real anchor + only the new increment estimated.
  state.recordSentEstimate(result.tokensAfter);

  return {
    modelMessages: await projectToModelMessages(result.parts),
    compacted: true,
    exhausted: result.exhausted,
    tokensAfter: result.tokensAfter,
  };
}
