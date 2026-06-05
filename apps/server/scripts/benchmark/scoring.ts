/**
 * V4 Compaction Quality Benchmark — scoring helpers.
 *
 * Generic building blocks for ground-truth checkers. Each case composes these
 * into its own `checkGroundTruth` function — see `cases/README.md`.
 */

import type { GroundTruthInput, GroundTruthResult, ToolCallTrace } from "./types";

// ============================================================================
// Single-criterion helpers
// ============================================================================

/** Substring match against the final assistant text. Case-insensitive. */
export function containsText(needle: string): (input: GroundTruthInput) => {
  pass: boolean;
  detail?: string;
} {
  const lower = needle.toLowerCase();
  return (input) => ({
    pass: input.finalAssistantText.toLowerCase().includes(lower),
    detail: input.finalAssistantText.toLowerCase().includes(lower) ? undefined : `missing "${needle}" in final answer`,
  });
}

/** At least N of the given substrings appear in the final answer. */
export function containsAtLeast(
  needles: readonly string[],
  min: number,
): (input: GroundTruthInput) => {
  pass: boolean;
  detail?: string;
} {
  return (input) => {
    const text = input.finalAssistantText.toLowerCase();
    const hits = needles.filter((n) => text.includes(n.toLowerCase()));
    return {
      pass: hits.length >= min,
      detail: hits.length >= min ? undefined : `${hits.length}/${min} required terms (${hits.join(", ")})`,
    };
  };
}

/** A file at `path` exists in the post-run fs change set (created or modified). */
export function fileExists(path: string): (input: GroundTruthInput) => {
  pass: boolean;
  detail?: string;
} {
  return (input) => {
    const op = input.fsChanges.get(path);
    return {
      pass: op === "created" || op === "modified",
      detail: op == null ? `file ${path} not touched` : undefined,
    };
  };
}

/** At least one tool call where `toolName` matches and `predicate(input)` holds. */
export function toolCalledMatching(
  toolName: string,
  predicate: (input: unknown) => boolean,
): (input: GroundTruthInput) => { pass: boolean; detail?: string } {
  return (input) => {
    const hit = input.allToolCalls.some((c) => c.toolName === toolName && predicate(c.input));
    return {
      pass: hit,
      detail: hit ? undefined : `no matching ${toolName} call`,
    };
  };
}

/** Tool was called at least `min` times across the whole run. */
export function toolCalledAtLeast(
  toolName: string,
  min: number,
): (input: GroundTruthInput) => {
  pass: boolean;
  detail?: string;
} {
  return (input) => {
    const count = input.allToolCalls.filter((c) => c.toolName === toolName).length;
    return {
      pass: count >= min,
      detail: count >= min ? undefined : `${toolName} called ${count}× (need ≥${min})`,
    };
  };
}

// ============================================================================
// Composer — builds a GroundTruthChecker from named criteria
// ============================================================================

export interface NamedCriterion {
  name: string;
  check: (input: GroundTruthInput) => { pass: boolean; detail?: string };
}

/**
 * Compose criteria into a checker. `outcomeCorrect = true` iff ALL criteria pass.
 * Each criterion's pass/detail is preserved for diagnostic reports.
 */
export function allOf(criteria: readonly NamedCriterion[]): (input: GroundTruthInput) => GroundTruthResult {
  return (input) => {
    const results = criteria.map((c) => {
      const r = c.check(input);
      return { name: c.name, pass: r.pass, detail: r.detail };
    });
    return {
      outcomeCorrect: results.every((r) => r.pass),
      criteria: results,
    };
  };
}

// ============================================================================
// Decision-quality proxy detectors
//
// These analyze tool-call traces post-run to populate `repeatToolCalls` /
// `retriedFailedApproaches`. The driver calls them when assembling metrics.
// ============================================================================

/**
 * Count tool calls where the same (toolName, resourceKey) appears more than once.
 * `resourceKeyOf` mirrors the agent's resourceKey extractor (e.g. read_file →
 * the `path` arg). Returns the **excess** — same-key calls beyond the first.
 */
export function countRepeatToolCalls(
  trace: readonly ToolCallTrace[],
  resourceKeyOf: (toolName: string, input: unknown) => string | null,
): number {
  const seen = new Map<string, number>();
  for (const call of trace) {
    const key = resourceKeyOf(call.toolName, call.input);
    if (key == null) continue;
    const composite = `${call.toolName}::${key}`;
    seen.set(composite, (seen.get(composite) ?? 0) + 1);
  }
  return [...seen.values()].reduce((acc, n) => acc + Math.max(0, n - 1), 0);
}
