/**
 * Incremental narrative summarize — runs the LLM summary call (primary → fallback
 * model) that summarizes one new turn into the current rolling summary.
 *
 * Text generation (NOT structured): the model emits an <analysis> scratchpad +
 * a <summary> block; we keep the <summary> text. Mirrors v2's summarize call,
 * but the input is INCREMENTAL (prior summary + one turn), not a full transcript.
 *
 * On success → the updated summary narrative + which model tier produced it.
 * On total failure → `null`; `summarize.ts` falls back to carrying the prior summary.
 */

import type { LanguageModelUsage } from "ai";

import type { FactEntry } from "@zapvol/common";

import { aiGenerateText } from "../../ai";
import type { CompactionDeps, Turn } from "../types";
import type { LlmTier } from "../utils/llm";
import { estimateTokens } from "../utils/messages";
import { extractSummaryBlock } from "../utils/transcript";
import { parseFactsBlock } from "./facts";
import {
  buildSummarizeUserPrompt,
  buildSegmentedUserPrompt,
  ROLLING_SYSTEM_PROMPT,
  SEGMENTED_SYSTEM_PROMPT,
  CC_SYSTEM_PROMPT,
} from "./summarize-prompt";
import { evictTurnForSummary } from "./evict-input";

/**
 * Σ-cap: once the rolling summary passes this token budget, the summarization is
 * told to actively compress it (not just append) — this is the deterministic, code-computed
 * trigger that ACTIVATES the prompt's demotion ladder (Preservation precedence P0–P3 +
 * Archived). Below it the fold only appends; above it `overBudget` injects the capNote and
 * the model demotes lower tiers first. Since the summarization rewrites the whole summary every
 * turn, compaction happens inside the normal summarize — no separate recompaction call.
 *
 * Sized as the rolling summary's steady-state ceiling: also the per-turn "memory tax" (Task
 * Context is re-read EVERY turn by the main agent), so a lower cap directly lowers recurring
 * token cost on long tasks. 2500 engages demotion on realistically long tasks while leaving
 * short / normal tasks (which never approach it) untouched. Tunable — raising trades a larger
 * per-turn read for fewer view_turn/file recall round-trips; lowering does the reverse.
 */
export const SUMMARY_BUDGET_TOKENS = 2500;

/**
 * Summarize-input budget reserves. The turn transcript must
 * leave room inside the COMPACTION model's window for the prompt scaffolding, the
 * carried prior summary, and the model's written summary OUTPUT:
 *
 *   turnBudget = W_compaction − scaffold − output − safety − prevSummary
 *
 * `W_compaction` is the compaction model's own window (`deps.compactionModel.contextWindow`).
 */
const SUMMARIZE_SCAFSUMMARIZE_RESERVE_TOKENS = 2000;
const SUMMARIZE_OUTPUT_RESERVE_TOKENS = SUMMARY_BUDGET_TOKENS;
const SUMMARIZE_SAFETY_BUFFER_TOKENS = 2000;
/** Floor — never reduce a turn below this, even on a tiny / misconfigured window. */
const MIN_SUMMARIZE_INPUT_BUDGET_TOKENS = 8000;

/** Tokens the turn transcript may occupy in the summarization prompt, given the compaction window. */
function computeSummarizeInputBudget(deps: CompactionDeps, prevSummary: string): number {
  const window = deps.compactionModel.contextWindow;
  // A missing / NaN window must fail OPEN to the floor, not propagate NaN: a NaN
  // budget makes every size comparison in `evictTurnForSummary` false, so an oversized
  // turn would never get reduced and would silently overflow the summarization.
  if (!Number.isFinite(window) || window <= 0) return MIN_SUMMARIZE_INPUT_BUDGET_TOKENS;
  const prevTokens = estimateTokens(prevSummary);
  const budget =
    window - SUMMARIZE_SCAFSUMMARIZE_RESERVE_TOKENS - SUMMARIZE_OUTPUT_RESERVE_TOKENS - SUMMARIZE_SAFETY_BUFFER_TOKENS - prevTokens;
  return Math.max(MIN_SUMMARIZE_INPUT_BUDGET_TOKENS, budget);
}

export interface TryLlmSummarizeParams {
  deps: CompactionDeps;
  /** Current rolling summary narrative (empty string on the first summarize). Ignored when `mode = "segmented"`. */
  prevSummary: string;
  /** Already-sanitized turn. */
  newTurn: Turn;
  /** The turn's assistant id — stamped onto parsed facts entries (segmented mode) as the view_turn anchor. */
  assistantId: string;
  /**
   * `rolling` (default) — summarize the turn into the cumulative summary (`prevSummary`).
   * `segmented` — summarize THIS turn alone with the focused segmented prompt (V2),
   * additionally parsing the `<facts>` block into structured entries.
   * `cc` — A/B test only: fold with the CC 9-section prompt on the rolling mechanism
   * (prev summary + this turn). No structured facts, no Σ-cap demotion. Not a production engine.
   */
  mode?: "rolling" | "segmented" | "cc";
  /** Segmented only — read-only `category:topic` keys for prompt-side key alignment. */
  existingTopics?: string[];
}

/**
 * Run primary → fallback model chain. Returns the updated summary narrative or
 * `null` if both tiers fail (network / empty / exception).
 */
export async function tryLlmSummarize(
  params: TryLlmSummarizeParams,
): Promise<{ summary: string; facts: FactEntry[]; tier: LlmTier; usage: LanguageModelUsage; modelId: string } | null> {
  const { deps } = params;
  const segmented = params.mode === "segmented";
  const cc = params.mode === "cc";
  const log = deps.logger.child({ module: "compaction.summarize" });

  // Σ-cap applies only to the rolling cumulative summary — segmented has no prior; cc is test-only.
  const prevTokens = segmented ? 0 : estimateTokens(params.prevSummary);
  const overBudget = !segmented && !cc && prevTokens > SUMMARY_BUDGET_TOKENS;
  if (overBudget) {
    log.info("compaction.summarize_summary_over_budget", {
      taskId: deps.taskId,
      prevTokens,
      budget: SUMMARY_BUDGET_TOKENS,
    });
  }

  // Bound the turn transcript to the compaction model's window BEFORE rendering it,
  // so a giant single turn can't overflow both tiers into the heuristic floor. Runs
  // once (not per-tier); the common case is a no-op early-return inside the reducer.
  const turnBudget = computeSummarizeInputBudget(deps, segmented ? "" : params.prevSummary);
  const reduction = await evictTurnForSummary(deps, params.newTurn, turnBudget);
  if (reduction.reduced) {
    log.info("compaction.summarize_turn_reduced", {
      taskId: deps.taskId,
      budget: turnBudget,
      tokensBefore: reduction.tokensBefore,
      tokensAfter: reduction.tokensAfter,
    });
  }
  const turnToSummarize = reduction.turn;

  // Current date — the per-call temporal-anchor value the prompt uses to mark time-bound
  // findings "(as of <date>)". UTC date is enough for staleness anchoring; the system prompt
  // holds the (cache-stable) rule, only this value is per-call.
  const nowDate = new Date().toISOString().slice(0, 10);

  const system = cc ? CC_SYSTEM_PROMPT : segmented ? SEGMENTED_SYSTEM_PROMPT : ROLLING_SYSTEM_PROMPT;
  const prompt = segmented
    ? buildSegmentedUserPrompt(turnToSummarize, nowDate, params.existingTopics ?? [])
    : buildSummarizeUserPrompt({ prevSummary: params.prevSummary, newTurn: turnToSummarize, nowDate, overBudget });

  const models: { modelId: string; tier: LlmTier }[] = [];
  models.push({ modelId: deps.compactionModel.id, tier: "primary" });
  if (deps.compactionFallbackModelId) models.push({ modelId: deps.compactionFallbackModelId, tier: "fallback" });

  for (const { modelId, tier } of models) {
    try {
      const { text, usage } = await aiGenerateText({
        model: deps.createModel(modelId),
        system,
        prompt,
      });
      const summary = extractSummaryBlock(text);
      if (summary.trim().length > 0) {
        // Segmented also extracts the union facts; rolling carries these in its narrative.
        const facts = segmented ? parseFactsBlock(text, params.assistantId) : [];
        log.info("compaction.summarize_llm_ok", {
          taskId: deps.taskId,
          modelId,
          tier,
          summaryChars: summary.length,
          factsCount: facts.length,
          inputTokens: usage.inputTokens,
          outputTokens: usage.outputTokens,
        });
        return { summary, facts, tier, usage, modelId };
      }
      log.warn("compaction.summarize_llm_empty", { taskId: deps.taskId, modelId, tier });
    } catch (error) {
      log.warn("compaction.summarize_llm_failed", { taskId: deps.taskId, modelId, tier, error });
    }
  }
  return null;
}
