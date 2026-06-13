/**
 * Render a `RollingSummaryPayload` into the markdown `## Task Context` block
 * that lives at the head of every prefix (after the system prompt, before the
 * raw window). Replaces the decision-log "## Decision Context" renderer.
 *
 * Pure function — no IO, no deps. Two parts (per V6 §3.1):
 *
 * ## Task Context
 * {summary}                          ← the CC-style 9-section narrative digest
 *
 * ### Resources Already Examined (do NOT re-read)
 * - file:/src/auth.ts (view_turn(a5_id))   ← deterministic touched map + anchors
 *
 * The `view_turn(assistantId)` anchors let the agent recover the full raw turn
 * when the narrative is insufficient.
 *
 * See `.claude/design/compaction-v6-rolling.md` §3.1.
 */

import type { RollingSummaryPayload, TouchedResource } from "@zapvol/common";

export function renderRollingSummary(payload: RollingSummaryPayload): string {
  const hasSummary = payload.summary.trim().length > 0;
  const hasTouched = payload.touched.length > 0;
  if (!hasSummary && !hasTouched) return "";

  const sections: string[] = ["## Task Context", ""];
  if (hasSummary) {
    sections.push(payload.summary.trim(), "");
  }
  appendTouched(sections, payload.touched);
  return sections.join("\n").trimEnd();
}

function appendTouched(sections: string[], touched: readonly TouchedResource[]): void {
  if (touched.length === 0) return;
  sections.push("### Resources Already Examined");
  sections.push("(Do NOT re-read / re-grep these; call view_turn(assistantId) if you need the full contents again.)");
  for (const t of touched) {
    sections.push(`- ${t.kind}:${t.identifier} (view_turn(${t.assistantId}))`);
  }
  sections.push("");
}
