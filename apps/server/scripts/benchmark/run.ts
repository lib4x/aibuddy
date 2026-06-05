/**
 * V4 Compaction Quality Benchmark — CLI entry.
 *
 * Usage:
 *   pnpm tsx apps/server/scripts/benchmark/run.ts                                  # full matrix, dry runner
 *   pnpm tsx apps/server/scripts/benchmark/run.ts --case c4-bug-investigation     # one case, all variants
 *   pnpm tsx apps/server/scripts/benchmark/run.ts --variant v4                    # all cases, one variant
 *   pnpm tsx apps/server/scripts/benchmark/run.ts --runner real                   # use the real agent runner (throws today)
 *
 * `--runner` choices:
 *   - `dry`  (default) — deterministic empty metrics; exercises case registry +
 *                         ground-truth scoring + output writing without LLM/DB.
 *   - `real`            — invokes runAgentLoop end-to-end. Not yet implemented;
 *                         throws with the roadmap location. See runners/real.ts.
 */

import "dotenv/config";

import { CASES, findCase } from "./cases";
import { runCase, runMatrix } from "./driver";
import { createDryRunAgentRunner } from "./runners/dry-run";
import { createRealAgentRunner } from "./runners/real";
import { ALL_VARIANTS, type AgentRunner, type Variant } from "./types";

// ============================================================================
// CLI parser — minimal, no extra deps
// ============================================================================

type RunnerKind = "dry" | "real";

interface CliArgs {
  caseId?: string;
  variant?: Variant;
  runner: RunnerKind;
}

function parseArgs(argv: readonly string[]): CliArgs {
  const args: CliArgs = { runner: "dry" };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--case") {
      args.caseId = argv[++i];
    } else if (a === "--variant") {
      const v = argv[++i];
      if (!ALL_VARIANTS.includes(v as Variant)) {
        throw new Error(`Unknown variant "${v}". Expected one of: ${ALL_VARIANTS.join(", ")}`);
      }
      args.variant = v as Variant;
    } else if (a === "--runner") {
      const r = argv[++i];
      if (r !== "dry" && r !== "real") {
        throw new Error(`Unknown runner "${r}". Expected "dry" or "real".`);
      }
      args.runner = r;
    } else if (a === "--help" || a === "-h") {
      printHelp();
      process.exit(0);
    } else if (a != null) {
      throw new Error(`Unknown argument "${a}"`);
    }
  }
  return args;
}

function printHelp(): void {
  console.log(`
V4 Compaction Quality Benchmark

Usage:
  pnpm tsx apps/server/scripts/benchmark/run.ts [--case <id>] [--variant <name>] [--runner dry|real]

Variants: ${ALL_VARIANTS.join(", ")}
Runners:  dry (default — empty metrics), real (full agent loop — not yet wired)
Cases:    ${CASES.length === 0 ? "(none registered yet)" : CASES.map((c) => c.caseId).join(", ")}

Results are written to apps/server/scripts/benchmark/results/.
`);
}

function pickRunner(kind: RunnerKind): AgentRunner {
  return kind === "real" ? createRealAgentRunner() : createDryRunAgentRunner();
}

// ============================================================================
// Main
// ============================================================================

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const runner = pickRunner(args.runner);

  console.log(`[bench] runner: ${args.runner}`);

  if (CASES.length === 0) {
    console.log("[bench] No cases registered yet — see cases/README.md to add one.");
    console.log("        Harness is ready; populate cases/<caseId>/case.ts then register in cases/index.ts.");
    return;
  }

  // Resolve case set
  let cases = CASES;
  if (args.caseId) {
    const found = findCase(args.caseId);
    if (!found) {
      throw new Error(`No case with id "${args.caseId}". Available: ${CASES.map((c) => c.caseId).join(", ")}`);
    }
    cases = [found];
  }

  // Single variant
  if (args.variant) {
    for (const c of cases) {
      await runCase(c, args.variant, runner);
    }
    return;
  }

  // Matrix
  await runMatrix(cases, runner);
}

main().catch((err) => {
  console.error("[bench] FAILED:", err);
  process.exit(1);
});
