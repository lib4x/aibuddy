/**
 * LLM extraction prompt — builds the system + user prompt for one extraction call.
 *
 * Prompt design (per `feedback_prompt_design` memory):
 * - System prompt = constitution (boundaries, invariants, output contract).
 * - User prompt = variable per-call data (active entries + new turn).
 * - Cache the constitution; only the per-call user prompt changes between extractions.
 */

import type { CompactionEntry } from "@zapvol/common";

import type { Turn } from "../types";

// ============================================================================
// System prompt — stable across all extraction calls, cache-friendly.
// ============================================================================

export const EXTRACTION_SYSTEM_PROMPT = `\
You are the extraction worker for an AI agent task's decision log.

A "decision log" is a typed, append-only record of facts, constraints,
approaches tried, resources examined, and goals — everything the agent needs
to make good decisions in future turns. After every completed turn, you
distill that turn's raw messages into structured entries.

# Entry types

- fact               Stable observation. e.g. "Auth lives in /src/auth.ts, OAuth-based."
- constraint         A rule the agent must obey. e.g. "rate limit 100 req/min."
- approach_success   A working path. e.g. did="implemented token-bucket in lib/limiter.ts".
- approach_failure   A path that did NOT work + why. CRITICAL: prevents retry.
- state_change       A mutation. e.g. "/lib/limiter.ts created", "tests passing".
- goal_update        Goal evolution (user changed the ask).
- resource_touched   File read, grep, or search — prevents re-exploration.

# Rules

1. **approach_failure is mandatory for any tried-and-failed approach.**
   Without this, the agent will retry the same failed approach. List the
   exact thing tried, why it failed, and which tool calls evidenced the failure.

2. **resource_touched for every file/grep/search.** One entry per distinct
   resource (path / pattern). Re-reading the same file in one turn is one entry.

3. **Be precise, not narrative.** Statements must be verifiable. Don't write
   "explored the codebase"; write "read /src/auth.ts" or "grep'd for 'rateLimit'".

4. **Brevity.** Each \`statement\` / \`did\` / \`tried\` field: one sentence max.

5. **Supersession is rare.** Only mark an existing entry superseded when there
   is EXPLICIT contradiction:
   - goal_update overrides a prior goal_update (user changed the ask)
   - approach_success solves a problem a prior approach_failure left open
   - fact corrected by a contradicting new fact
   Routine elaboration is NOT supersession.

6. **No invented IDs.** \`supersessions[].entryId\` must reference an entry
   from the "Existing active entries" list. If unsure, omit.

# Output

JSON object with:
- \`newEntries\`: list of new entries to add (can be empty)
- \`supersessions\`: list of \`{ entryId, reason }\` for entries to mark superseded
  (can be empty)
- For every new entry, set \`assistantId\` to the assistant id of the new turn.
- For every new entry, set \`confidence\` to "high" (this is the LLM-tier output).

If the new turn produced no decision-supporting content (rare — usually
indicates a short clarification turn), return both lists empty.`;

// ============================================================================
// User prompt — per-call variable content.
// ============================================================================

export interface BuildUserPromptParams {
  assistantId: string;
  prevActiveEntries: readonly CompactionEntry[];
  /** Already-sanitized turn payload (caller runs sanitizeForLLM before this). */
  newTurn: Turn;
}

export function buildExtractionUserPrompt(params: BuildUserPromptParams): string {
  return `\
# New turn (assistantId = ${params.assistantId})

The just-completed turn — extract decision-supporting entries from this.

${formatTurn(params.newTurn)}

# Existing active decision log entries

${formatActiveEntries(params.prevActiveEntries)}

# Task

Produce \`newEntries\` and \`supersessions\` per the system prompt rules.
All \`newEntries[].assistantId\` must equal "${params.assistantId}".`;
}

// ---------------------------------------------------------------------------
// Formatting helpers — keep terse; LLM doesn't need rich formatting.
// ---------------------------------------------------------------------------

function formatTurn(turn: Turn): string {
  return `\
## User
${stringifyParts(turn.user.parts)}

## Assistant (id = ${turn.assistant.id})
${stringifyParts(turn.assistant.parts)}`;
}

function stringifyParts(parts: unknown): string {
  // Trust caller-side sanitize. Use JSON for the LLM; structured output is
  // easier for it to parse than ad-hoc text dumps of tool calls.
  try {
    return JSON.stringify(parts, null, 2);
  } catch {
    // Shouldn't happen post-sanitize, but defend anyway — sanitize is the bug-detector.
    return "[unstringifiable parts — sanitize bug]";
  }
}

function formatActiveEntries(entries: readonly CompactionEntry[]): string {
  if (entries.length === 0) return "(none — this is the first turn or all entries previously superseded)";

  // Group by type for readability — entries of the same type cluster.
  const byType = new Map<string, CompactionEntry[]>();
  for (const e of entries) {
    const bucket = byType.get(e.entryType) ?? [];
    bucket.push(e);
    byType.set(e.entryType, bucket);
  }

  const sections: string[] = [];
  for (const [type, group] of byType) {
    sections.push(`## ${type}`);
    for (const e of group) {
      sections.push(`- entryId=${e.id} (turn ${e.assistantId}): ${JSON.stringify(e.content)}`);
    }
  }
  return sections.join("\n");
}
