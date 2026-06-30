/**
 * Render a `RollingSummaryPayload` into the markdown `## Task Context` block at
 * the head of every prefix (after the system prompt, before the raw window).
 * Pure — no IO, no deps. Emits the cumulative narrative summary (rolling carries its
 * facts — decisions / ruled-out / examined resources — inside that narrative).
 */

import type { RollingSummaryPayload } from "@zapvol/common";

export function renderRollingSummary(payload: RollingSummaryPayload): string {
  const summary = payload.summary.trim();
  if (summary.length === 0) return "";
  return ["## Task Context", "", summary].join("\n").trimEnd();
}
