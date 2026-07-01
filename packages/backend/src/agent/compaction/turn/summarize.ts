/**
 * Summarize one completed turn into the summary payload. Orchestrates:
 *   - narrative `summary` — LLM summarize (rolling: prior summary + this turn;
 *     segmented: this turn alone) via `./summarize-llm`; on LLM failure carries the
 *     prior summary forward (heuristic floor).
 *   - `facts` (segmented only) — durable union-facts the LLM extracts from the turn's
 *     `<facts>` block, merged via `./facts`. Rolling carries these in its narrative.
 *
 * Invariants: never throws, never returns null.
 */

import type { FallbackTier, RollingSummaryPayload } from "@zapvol/common";

import type { CompactionDeps, Turn } from "../types";
import { sanitizeForLLM } from "../utils/sanitize";
import { mergeFacts } from "./facts";
import { tryLlmSummarize } from "./summarize-llm";

export function emptyPayload(): RollingSummaryPayload {
  return { summary: "", facts: [] };
}

export interface SummarizeParams {
  deps: CompactionDeps;
  assistantId: string;
  /** The previous rolling generation's payload, or null on the first summarize. */
  prevPayload: RollingSummaryPayload | null;
  newTurn: Turn;
  /**
   * `rolling` (default) — summarize into the cumulative narrative. `segmented` — summarize
   * this turn alone with the focused segmented prompt (V2 engine). `cc` — A/B test only: fold
   * with the CC 9-section prompt on the rolling mechanism (replay tool / `--prompt cc`).
   */
  mode?: "rolling" | "segmented" | "cc";
  /**
   * Segmented only — read-only `category:topic` keys already in the facts store (prior
   * committed turns), fed to the prompt so the model REUSES keys instead of guessing.
   * Read-to-align, never rewrite → preserves drift-freeness.
   */
  existingTopics?: string[];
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
 * `visited` always advances deterministically. `summary` is summarized incrementally
 * by the LLM (prior summary + this turn); on LLM failure it carries the prior
 * summary forward (heuristic floor). fallbackTier reflects which tier produced it.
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
      assistantId: params.assistantId,
      mode: params.mode,
      existingTopics: params.existingTopics,
    });
    if (llm) {
      // Segmented stores only THIS turn's facts (prev is null); the cross-turn union
      // happens at read in `v2/format-context`. Rolling's llm.facts is always [].
      const facts = mergeFacts(prev.facts ?? [], llm.facts);
      return {
        payload: { summary: llm.summary, facts },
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

  // Heuristic floor — both LLM tiers failed. Carry the prior summary + facts forward
  // unchanged. (Segmented prev is null → empty this turn; the LLM-sourced facts has no
  // deterministic floor — a failed turn simply contributes nothing.)
  return {
    payload: { summary: prev.summary, facts: prev.facts ?? [] },
    fallbackTier: "heuristic",
    inputTokens: null,
    outputTokens: null,
    cachedInputTokens: null,
    modelId: null,
  };
}
