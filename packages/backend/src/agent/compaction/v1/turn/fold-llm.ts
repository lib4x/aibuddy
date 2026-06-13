/**
 * Incremental narrative fold — runs the LLM summary call (primary → fallback
 * model) that folds one new turn into the current rolling summary.
 *
 * Text generation (NOT structured): the model emits an <analysis> scratchpad +
 * a <summary> block; we keep the <summary> text. Mirrors v2's summarize call,
 * but the input is INCREMENTAL (prior summary + one turn), not a full transcript.
 *
 * On success → the updated summary narrative + which model tier produced it.
 * On total failure → `null`; `fold.ts` falls back to carrying the prior summary.
 *
 * See `.claude/design/compaction-v6-rolling.md` §3.1.
 */

import { aiGenerateText } from "../../../ai";
import type { LlmTier } from "../../utils/llm";
import { estimateTokens } from "../../utils/messages";
import type { CompactionDeps, Turn } from "../../types";
import { extractSummaryBlock } from "../../utils/transcript";
import { buildFoldUserPrompt, FOLD_SYSTEM_PROMPT } from "./fold-prompt";

/**
 * Σ-cap (§12 P6): once the rolling summary passes this token budget, the fold is
 * told to actively compress it (not just append). Since the fold rewrites the
 * whole summary every turn, the compaction happens inside the normal fold — no
 * separate recompaction call. Generous ceiling: bounds unbounded growth on long
 * tasks without forcing premature compression on normal ones.
 */
const SUMMARY_BUDGET_TOKENS = 4000;

export interface TryLlmFoldParams {
  deps: CompactionDeps;
  /** Current rolling summary narrative (empty string on the first fold). */
  prevSummary: string;
  /** Already-sanitized turn. */
  newTurn: Turn;
}

/**
 * Run primary → fallback model chain. Returns the updated summary narrative or
 * `null` if both tiers fail (network / empty / exception).
 */
export async function tryLlmFold(params: TryLlmFoldParams): Promise<{ summary: string; tier: LlmTier } | null> {
  const { deps } = params;
  const log = deps.logger.child({ module: "compaction.fold" });

  // Σ-cap: if the prior summary is over budget, tell the fold to compress it down.
  const prevTokens = estimateTokens(params.prevSummary);
  const overBudget = prevTokens > SUMMARY_BUDGET_TOKENS;
  if (overBudget) {
    log.info("compaction.fold_summary_over_budget", {
      taskId: deps.taskId,
      prevTokens,
      budget: SUMMARY_BUDGET_TOKENS,
    });
  }

  const prompt = buildFoldUserPrompt({ prevSummary: params.prevSummary, newTurn: params.newTurn, overBudget });

  const models: { modelId: string; tier: LlmTier }[] = [];
  if (deps.compactionModelId) models.push({ modelId: deps.compactionModelId, tier: "primary" });
  if (deps.compactionFallbackModelId) models.push({ modelId: deps.compactionFallbackModelId, tier: "fallback" });

  for (const { modelId, tier } of models) {
    try {
      const { text } = await aiGenerateText({
        model: deps.createModel(modelId),
        system: FOLD_SYSTEM_PROMPT,
        prompt,
      });
      const summary = extractSummaryBlock(text);
      if (summary.trim().length > 0) {
        log.info("compaction.fold_llm_ok", { taskId: deps.taskId, modelId, tier, summaryChars: summary.length });
        return { summary, tier };
      }
      log.warn("compaction.fold_llm_empty", { taskId: deps.taskId, modelId, tier });
    } catch (error) {
      log.warn("compaction.fold_llm_failed", { taskId: deps.taskId, modelId, tier, error });
    }
  }
  return null;
}
