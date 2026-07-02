/**
 * Bound the summarization INPUT — reduce ONE turn's transcript to a token budget sized against
 * the COMPACTION model's window, before it is rendered into the summarization prompt.
 *
 * Why: a single turn's assistant message holds a full multi-step trajectory (many tool
 * calls + text parts). `formatTranscript`'s per-tool-call char caps bound each part but
 * NOT the aggregate, and text parts are uncapped there — so a big turn can still exceed
 * the compaction model's window, both summarize tiers throw, and the turn's narrative is lost
 * to the heuristic floor. This bounds the aggregate.
 *
 * Mechanism is the shared `evictToBudget` (same two legs as the in-loop step
 * compactor): swap durable semantic-compacted tool forms, then drop oldest tool outputs.
 * The summarize's policy on top of it:
 *   - single budget → `swapTarget === redline`.
 *   - `exhausted` is ABSORBED (never thrown): if a turn is still over budget after both
 *     legs (e.g. one giant text part, no droppable tools), the reduced turn is returned
 *     anyway — `formatTranscript`'s char caps + `sanitizeForLLM` are the final floor and
 *     the summarization's heuristic fallback covers a residual overflow. NEVER throws (summarize invariant).
 *
 * The `user` message is never touched (it carries no tool parts).
 */

import type { UIMessage } from "ai";

import { createToolCompactor } from "../tool-compactor";
import { evictToBudget } from "../tool/evict-budget";
import type { CompactionDeps, Turn } from "../types";
import { estimateTokens } from "../utils/messages";

export interface EvictTurnResult {
  /** The (possibly reduced) turn — `user` is always untouched. */
  turn: Turn;
  /** Whether any reduction was applied (false ⇒ the turn already fit the budget). */
  reduced: boolean;
  tokensBefore: number;
  tokensAfter: number;
}

/**
 * Reduce `turn` so its estimated transcript fits `budgetTokens`. Returns the turn
 * unchanged (`reduced: false`) when it already fits — the common path.
 */
export async function evictTurnForSummary(
  deps: CompactionDeps,
  turn: Turn,
  budgetTokens: number,
): Promise<EvictTurnResult> {
  // msgIdx 0 = user, 1 = assistant. Both are measured so the budget reflects the full
  // transcript; only the assistant carries tool parts, so only it is ever reduced.
  const messages: UIMessage[] = [turn.user, turn.assistant];
  const before = estimateTokens(messages);
  if (before <= budgetTokens) {
    return { turn, reduced: false, tokensBefore: before, tokensAfter: before };
  }

  const result = await evictToBudget(messages, {
    swapTarget: budgetTokens,
    redline: budgetTokens,
    seedTokens: before,
    toolCompactor: createToolCompactor(deps),
    deps,
  });

  return {
    turn: { user: turn.user, assistant: result.messages[1] as Turn["assistant"] },
    reduced: true,
    tokensBefore: before,
    tokensAfter: result.tokensAfter,
  };
}
