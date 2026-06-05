/**
 * Benchmark case registry.
 *
 * Each case lives in its own directory: `cases/<caseId>/case.ts` exports a
 * `BenchmarkCase` as default. Register the import here to add it to the matrix.
 *
 * Naming convention: `<short-id>-<kebab-description>`, e.g. `c4-bug-investigation`.
 * Case IDs are stable identifiers that show up in results/ filenames and dashboards.
 *
 * See `cases/README.md` for the full case authoring guide.
 */

import type { BenchmarkCase } from "../types";

// ---------------------------------------------------------------------------
// Registered cases — populate as cases land. Order doesn't matter; the matrix
// runner iterates this array.
// ---------------------------------------------------------------------------

export const CASES: readonly BenchmarkCase[] = [
  // Example registration (uncomment when case lands):
  // (await import("./c4-bug-investigation/case")).default,
];

// ---------------------------------------------------------------------------
// Convenience: lookup by id
// ---------------------------------------------------------------------------

export function findCase(caseId: string): BenchmarkCase | undefined {
  return CASES.find((c) => c.caseId === caseId);
}
