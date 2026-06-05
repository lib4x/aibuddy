/**
 * Three-tier extraction orchestrator.
 *
 * Invariants (per `.claude/design/compaction-decision-log.md` §11):
 * - **Never returns null. Never throws.**
 * - On both LLM tiers failing, heuristic runs and returns at minimum an
 * empty result — agent path is unblocked, even if no entries land.
 * - All non-heuristic output carries `confidence='high'`; heuristic output
 * carries `confidence='low'` so prompt-side rendering can flag advisory.
 */

import type { CompactionEntry, ExtractionResult } from "@zapvol/common";

import type { CompactionDeps, Turn } from "../types";
import { extractHeuristic } from "./extract-heuristic";
import { tryLlmExtract } from "./extract-llm";
import { sanitizeForLLM } from "./sanitize";

export interface ExtractCompactionEntriesParams {
  deps: CompactionDeps;
  assistantId: string;
  prevActiveEntries: readonly CompactionEntry[];
  newTurn: Turn;
}

/**
 * Run the full extraction pipeline:
 * Tier 1 (primary model) → Tier 2 (fallback model) → Tier 3 (heuristic).
 *
 * The first non-null result wins. Heuristic is the floor — its output is
 * always defined, even if empty.
 */
export async function extractCompactionEntries(params: ExtractCompactionEntriesParams): Promise<ExtractionResult> {
  // Sanitize once — both LLM tiers and the heuristic receive the same payload.
  // Heuristic doesn't need it for safety (no JSON.stringify), but keeping a
  // single sanitized turn keeps the contract simple.
  const safeTurn = sanitizeForLLM(params.newTurn);

  try {
    // Tier 1 + Tier 2 are folded into tryLlmExtract (primary → fallback model).
    const llmResult = await tryLlmExtract({
      deps: params.deps,
      assistantId: params.assistantId,
      prevActiveEntries: params.prevActiveEntries,
      newTurn: safeTurn,
    });
    if (llmResult) return llmResult;
  } catch (error) {
    // tryLlmExtract is supposed to swallow exceptions and return null. Any
    // exception escaping this far is a code bug — log and continue to heuristic
    // so the agent isn't blocked.
    params.deps.logger.warn("compaction.extract_llm_threw", {
      taskId: params.deps.taskId,
      assistantId: params.assistantId,
      error,
    });
  }

  // Tier 3 — heuristic. Never throws by construction; if it does, the bug is
  // in extractHeuristic itself and should not be masked here.
  return extractHeuristic(safeTurn);
}
