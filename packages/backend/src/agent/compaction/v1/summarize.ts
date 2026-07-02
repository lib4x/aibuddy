/**
 * Summarize one completed turn into the summary payload. LLM summarize (prior summary + this turn)
 * via `./summarize-llm`; on LLM failure carries the prior summary forward (heuristic floor).
 *
 * Invariants: never throws, never returns null.
 */

import type { FallbackTier, RollingSummaryPayload } from "@zapvol/common";

import type { CompactionDeps, Turn } from "../types";
import { sanitizeForLLM } from "../utils/sanitize";
import { tryLlmSummarize } from "./summarize-llm";

export function emptyPayload(): RollingSummaryPayload {
  return { summary: "" };
}

export interface SummarizeParams {
  deps: CompactionDeps;
  assistantId: string;
  /** The previous rolling generation's payload, or null on the first summarize. */
  prevPayload: RollingSummaryPayload | null;
  newTurn: Turn;
  /**
   * `rolling` (default) — summarize into the cumulative narrative. `cc` — A/B test only: fold
   * with the CC 9-section prompt on the rolling mechanism (replay tool / `--prompt cc`).
   */
  mode?: "rolling" | "cc";
}

export interface SummarizeResult {
  payload: RollingSummaryPayload;
  fallbackTier: FallbackTier;
  /** Compaction-model usage (cost accounting). All null on the heuristic floor (no LLM call). */
  inputTokens: number | null;
  outputTokens: number | null;
  cachedInputTokens: number | null;
  modelId: string | null;
}

/**
 * Summarize `newTurn` into `prevPayload`, producing the next cumulative payload.
 *
 * `summary` is summarized incrementally by the LLM (prior summary + this turn); on LLM failure it
 * carries the prior summary forward (heuristic floor). `fallbackTier` reflects which tier produced it.
 */
export async function summarizeTurn(params: SummarizeParams): Promise<SummarizeResult> {
  const prev = params.prevPayload ?? emptyPayload();
  const safeTurn = sanitizeForLLM(params.newTurn);

  // Incremental narrative summarize (prior summary + this turn), primary → fallback.
  try {
    const llm = await tryLlmSummarize({
      deps: params.deps,
      prevSummary: prev.summary,
      newTurn: safeTurn,
      mode: params.mode,
    });
    if (llm) {
      return {
        payload: { summary: llm.summary },
        fallbackTier: llm.tier,
        inputTokens: llm.usage.inputTokens ?? null,
        outputTokens: llm.usage.outputTokens ?? null,
        cachedInputTokens: llm.usage.inputTokenDetails?.cacheReadTokens ?? null,
        modelId: llm.modelId,
      };
    }
  } catch (error) {
    // tryLlmSummarize should swallow and return null; any throw escaping here is a
    // code bug — log and fall through to the heuristic floor (never block).
    params.deps.logger.warn("compaction.summarize_llm_threw", {
      taskId: params.deps.taskId,
      assistantId: params.assistantId,
      error,
    });
  }

  // Heuristic floor — both LLM tiers failed. Carry the prior summary forward unchanged.
  return {
    payload: { summary: prev.summary },
    fallbackTier: "heuristic",
    inputTokens: null,
    outputTokens: null,
    cachedInputTokens: null,
    modelId: null,
  };
}
