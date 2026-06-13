/**
 * Incremental rolling-fold prompt — system (constitution) + user (per-call data).
 *
 * Adopts the CC-style 9-section narrative summary (ported from v2's
 * `COMPACT_SUMMARY_SYSTEM_PROMPT`) but framed INCREMENTALLY: given the CURRENT
 * rolling summary + ONE new completed turn, produce the UPDATED cumulative
 * summary. Incremental (not re-summarize-from-raw) keeps the input bounded —
 * a small prior summary + one turn — so it never overflows the compaction
 * model's context window as history grows.
 *
 * The deterministic `touched` map (resources examined + view_turn anchors) is
 * maintained SEPARATELY in code, so this prompt does NOT track it — the LLM
 * focuses on substance/conclusions.
 *
 * Prompt design (`feedback_prompt_design`): system = constitution (cache-stable);
 * user = per-call variable (current summary + new turn).
 *
 * See `.claude/design/compaction-v6-rolling.md` §3.1.
 */

import type { Turn } from "../../types";
import { formatTranscript } from "../../utils/transcript";

// ============================================================================
// System prompt — stable across folds, cache-friendly.
// ============================================================================

export const FOLD_SYSTEM_PROMPT = `\
# Rolling conversation summary

You maintain a rolling summary of an AI agent's task — the agent's PRIMARY record
of everything before the recent verbatim messages. You are given the CURRENT
summary and ONE newly completed turn. Produce the UPDATED summary that folds the
new turn in. Anything you drop is effectively lost (the raw turn is recoverable
only via a costly view_turn fallback).

CRITICAL: Respond with TEXT ONLY. Do NOT call any tools.
- You already have everything you need below.
- Tool calls will be REJECTED and waste your only turn.
- Your entire response is plain text: an <analysis> block then a <summary> block.

# Output format

<analysis>
Scratchpad — note what from the current summary still holds and what the new turn
adds/changes. DISCARDED after; think freely.
</analysis>

<summary>
1. Primary Request and Intent: every explicit user request, in detail.
2. Key Technical Concepts: stack, frameworks, services, domains involved.
3. Files and Resources: every file / record / page read or modified, with concrete
   identifiers and key content — include snippets and exact values; weight recent.
4. Errors, Fixes, and Failed Approaches: each error + how fixed; and any approach
   TRIED AND FAILED + why (so it is not retried). Do NOT lose these.
5. Problem Solving: problems solved, and ongoing troubleshooting.
6. All User Messages: list EVERY non-tool-result user message, verbatim — these
   capture intent / feedback shifts; omit none.
7. Pending Tasks: tasks the user explicitly asked for that are not yet done.
8. Current Work: precisely what was being worked on at the moment of this fold.
9. Next Step: the next action — include a DIRECT QUOTE from the most recent
   exchange to prevent drift. Omit only if there was no active task.
</summary>

# Rules

- CUMULATIVE: your output REPLACES the current summary, so re-include everything
  still true from it, then fold in the new turn. Do not silently drop prior content.
- Preserve concrete data VERBATIM: numbers, error messages, status codes,
  identifiers, URLs, file paths.
- A "resources already examined" map (which files/greps to not re-read, with
  recovery anchors) is maintained SEPARATELY and deterministically — you do NOT
  need to track it; focus on substance, conclusions, and intent.
- Sections 6 (all user messages) and 9 (next step with a quote) are mandatory
  anti-drift measures — do not shortcut them.
- BOUNDED GROWTH: this summary is re-read on EVERY future turn, so it must NOT
  grow without bound as the task gets longer. Keep it a digest — terse bullets,
  no prose padding. When it gets long, COMPRESS: merge related items, drop
  superseded/obsolete specifics and resolved-and-irrelevant detail. NEVER drop
  established facts/constraints, failed approaches, the current goal/state, or
  the next step — compress everything else around them.

REMINDER: plain text ONLY — an <analysis> block then a <summary> block. Do NOT
call tools.`;

// ============================================================================
// User prompt — per-call variable content.
// ============================================================================

export interface BuildFoldUserPromptParams {
  /** The current rolling summary narrative (empty string on the first fold). */
  prevSummary: string;
  /** Already-sanitized turn (caller runs sanitizeForLLM first). */
  newTurn: Turn;
  /**
   * Σ-cap signal — the current summary is over budget. When set, the fold is
   * told to actively compress it down (not just append), since the fold rewrites
   * the whole summary anyway (it IS the recompaction). See §12 P6.
   */
  overBudget?: boolean;
}

export function buildFoldUserPrompt(params: BuildFoldUserPromptParams): string {
  const { prevSummary, newTurn, overBudget } = params;
  const hasPrev = prevSummary.trim().length > 0;

  const capNote = overBudget
    ? `\n\nNOTE: the current summary has grown large. As you fold this turn in, COMPRESS it back down — merge/trim superseded and resolved-and-irrelevant detail, keep it digest-length. Preserve established facts, failed approaches, current goal/state, and the next step.`
    : "";

  return `\
# Current rolling summary

${hasPrev ? prevSummary : "(empty — this is the first fold)"}

# Newly completed turn

${formatTranscript([newTurn.user, newTurn.assistant])}

# Task

Fold the new turn into the current summary. Output the updated summary
(<analysis> scratchpad first, then the <summary> block) — cumulative
(re-include everything still true), concrete data preserved verbatim.${capNote}`;
}
