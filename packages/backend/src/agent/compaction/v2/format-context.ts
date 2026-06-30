/**
 * Render the V2 segmented `## Task Context` block.
 *
 * Regions, in order of decreasing immediacy:
 *   1. **Recent turns** — the kept window of segmented summaries, verbatim (each is
 *      that turn's focused outcome; immutable → drift-free + cache-friendly).
 *   2. **Facts** — `facts` entries (decisions / constraints / ruled-out / facts)
 *      UNIONED across every turn ≤ anchor (kept + dropped). This is the long-horizon
 *      density backbone: the durable union-facts survive even when a turn's narrative
 *      drops to the one-line index.
 *   3. **Earlier turns** — a deterministic one-line index per dropped turn + a
 *      `view_turn(assistantId)` anchor, so the agent knows they happened and can
 *      expand on demand (the long-horizon anti-amnesia breadcrumb).
 *
 * Contrast with rolling's `renderRollingSummary` (one cumulative narrative). Pure
 * function — no IO, no deps.
 */

import type { FactEntry, RollingSummary } from "@zapvol/common";

import { appendFactsBlock, mergeFacts } from "../turn";

/** Kept = rendered verbatim (recent window); dropped = index-only (older). */
export function renderSegmentedContext(kept: readonly RollingSummary[], dropped: readonly RollingSummary[]): string {
  if (kept.length === 0 && dropped.length === 0) return "";

  const sections: string[] = ["## Task Context", ""];

  if (kept.length > 0) {
    sections.push("### Recent Turns");
    sections.push("");
    for (const k of kept) {
      const body = k.payload.summary.trim();
      sections.push(`#### Turn ${k.assistantId}`);
      if (body) sections.push(body, "");
    }
  }

  // Facts — unioned across the WHOLE window (oldest→newest so recency wins
  // for superseding categories), so durable union-facts survive even for dropped turns.
  const ordered = [...dropped, ...kept];
  appendFactsBlock(sections, mergeAllFacts(ordered));

  if (dropped.length > 0) {
    sections.push("### Earlier Turns (compacted out — call view_turn(assistantId) to expand)");
    sections.push("");
    for (const d of dropped) {
      sections.push(`- turn ${d.assistantId}: ${firstLine(d.payload.summary)} (view_turn(${d.assistantId}))`);
    }
    sections.push("");
  }

  return sections.join("\n").trimEnd();
}

function mergeAllFacts(rows: readonly RollingSummary[]): FactEntry[] {
  let acc: FactEntry[] = [];
  for (const r of rows) acc = mergeFacts(acc, r.payload.facts ?? []);
  return acc;
}

function firstLine(summary: string): string {
  const line = (summary.split("\n").find((l) => l.trim().length > 0) ?? "").trim();
  if (line.length === 0) return "(no summary)";
  return line.length > 160 ? `${line.slice(0, 159)}…` : line;
}
