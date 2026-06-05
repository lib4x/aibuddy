/**
 * Render `CompactionEntry[]` into the markdown `## Decision Context` block
 * that lives at the head of every prefix (after the system prompt, before
 * R_{n-1} raw messages).
 *
 * Pure function — no IO, no deps. Output design (per decision-log doc §2.1):
 *
 * ## Goal
 * User wants ... | Done: ... | Remaining: ...
 *
 * ## Current State
 * {file/state changes — what's been modified}
 *
 * ## Knowledge
 * Facts: ... | Constraints: ...
 *
 * ## Approaches
 * ✓ Success: ...
 * ✗ Failed (do NOT retry): tried X → failed because Y
 *
 * ## Resources Already Examined
 * - file:/src/auth.ts (turn R_3 → view_turn(a3_id))
 *
 * Every entry mention includes its `view_turn(assistantId)` anchor so the
 * agent knows it can fetch the raw turn if the summary is insufficient.
 */

import type {
  ApproachFailureContent,
  ApproachSuccessContent,
  CompactionEntry,
  ConstraintContent,
  EntryType,
  FactContent,
  GoalUpdateContent,
  ResourceTouchedContent,
  StateChangeContent,
} from "@zapvol/common";

// ============================================================================
// Public entry
// ============================================================================

export function formatDecisionContext(entries: readonly CompactionEntry[]): string {
  if (entries.length === 0) return "";

  const grouped = groupByType(entries);
  const sections: string[] = ["## Decision Context", ""];

  appendGoalSection(sections, grouped.goal_update);
  appendStateSection(sections, grouped.state_change);
  appendKnowledgeSection(sections, grouped.fact, grouped.constraint);
  appendApproachesSection(sections, grouped.approach_success, grouped.approach_failure);
  appendResourcesSection(sections, grouped.resource_touched);

  return sections.join("\n").trimEnd();
}

// ============================================================================
// Helpers — grouping
// ============================================================================

type GroupedEntries = Partial<Record<EntryType, CompactionEntry[]>>;

function groupByType(entries: readonly CompactionEntry[]): GroupedEntries {
  const out: GroupedEntries = {};
  for (const e of entries) {
    const bucket = out[e.entryType] ?? [];
    bucket.push(e);
    out[e.entryType] = bucket;
  }
  return out;
}

// ============================================================================
// Helpers — section formatters
//
// Each section produces zero or more lines. Anchor format:
// `(R_{turnIdx} → view_turn(assistantId))`
// — the agent learns this pattern from the system prompt; renderer just emits.
// ============================================================================

/** "R_N" turn label from the assistantId — N comes from the entry's ordering in active set. */
function anchorFor(entry: CompactionEntry): string {
  return `→ view_turn(${entry.assistantId})`;
}

function appendGoalSection(sections: string[], entries: CompactionEntry[] | undefined): void {
  if (!entries?.length) return;
  // Most recent goal_update wins — earlier goals are superseded but kept for audit.
  const latest = entries[entries.length - 1];
  const content = latest.content as GoalUpdateContent;
  const statusBadge =
    content.status === "achieved" ? "[done]" : content.status === "abandoned" ? "[abandoned]" : "[active]";
  sections.push("### Goal");
  sections.push(`${statusBadge} ${content.goal} (${anchorFor(latest)})`);
  sections.push("");
}

function appendStateSection(sections: string[], entries: CompactionEntry[] | undefined): void {
  if (!entries?.length) return;
  sections.push("### Current State");
  for (const e of entries) {
    const content = e.content as StateChangeContent;
    const transition = content.from ? `${content.from} → ${content.to}` : content.to;
    sections.push(`- ${content.what}: ${transition} (${anchorFor(e)})`);
  }
  sections.push("");
}

function appendKnowledgeSection(
  sections: string[],
  facts: CompactionEntry[] | undefined,
  constraints: CompactionEntry[] | undefined,
): void {
  if (!facts?.length && !constraints?.length) return;
  sections.push("### Knowledge");
  if (facts?.length) {
    for (const e of facts) {
      const content = e.content as FactContent;
      sections.push(`- Fact: ${content.statement} (${anchorFor(e)})`);
    }
  }
  if (constraints?.length) {
    for (const e of constraints) {
      const content = e.content as ConstraintContent;
      sections.push(`- Constraint [${content.source}]: ${content.statement} (${anchorFor(e)})`);
    }
  }
  sections.push("");
}

function appendApproachesSection(
  sections: string[],
  successes: CompactionEntry[] | undefined,
  failures: CompactionEntry[] | undefined,
): void {
  if (!successes?.length && !failures?.length) return;
  sections.push("### Approaches");
  if (successes?.length) {
    for (const e of successes) {
      const content = e.content as ApproachSuccessContent;
      const files = content.filesAffected.length > 0 ? ` [files: ${content.filesAffected.join(", ")}]` : "";
      sections.push(`- ✓ ${content.did} → ${content.outcome}${files} (${anchorFor(e)})`);
    }
  }
  if (failures?.length) {
    // **Critical block** — emphasize "do NOT retry" so the model treats this as terminal.
    sections.push("- ✗ Do NOT retry these failed approaches:");
    for (const e of failures) {
      const content = e.content as ApproachFailureContent;
      sections.push(` - tried ${content.tried} → failed because ${content.failureReason} (${anchorFor(e)})`);
    }
  }
  sections.push("");
}

function appendResourcesSection(sections: string[], entries: CompactionEntry[] | undefined): void {
  if (!entries?.length) return;
  sections.push("### Resources Already Examined");
  sections.push("(Do NOT re-read / re-grep these; use view_turn(...) if you need the contents again.)");
  for (const e of entries) {
    const content = e.content as ResourceTouchedContent;
    sections.push(
      `- ${content.resourceType}:${content.identifier} (last turn ${content.lastReadTurn} ${anchorFor(e)})`,
    );
  }
  sections.push("");
}
