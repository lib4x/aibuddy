/**
 * Online outcome-gate CLI.
 *
 *   pnpm --filter @zapvol/server exec tsx scripts/benchmark/online-gate/run.ts
 *   pnpm --filter @zapvol/server exec tsx scripts/benchmark/online-gate/run.ts --case recall-fact
 *
 * Runs each case under {baseline, v6}, checks ground truth, and reports the gate:
 *
 *   PASS iff  v6.outcomeCorrectRate ≥ baseline.outcomeCorrectRate × 0.95
 *        AND  v6 contextLengthErrors == 0
 *
 * Requires a provider API key in env (.env) for TIER.modelId — it runs the live
 * agent loop. The chosen RAW_WINDOW_BUDGET_RATIO is the one in backend config
 * (calibrated offline); this gate confirms it doesn't hurt outcomes.
 */

import "dotenv/config";

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import type { Logger } from "@zapvol/backend";

import { findOnlineCase, ONLINE_CASES } from "./cases";
import { runOnlineCase, TIER } from "./runner";
import { VARIANTS, type GateMetrics, type OnlineCase, type Variant } from "./types";

const RESULTS_DIR = join(__dirname, "..", "results");
const PASS_RATIO = 0.95;

// Minimal console logger (the agent loop logs are noisy; route to stderr).
const log: Logger = {
  debug: () => {},
  info: (event, data) => console.error(`  [info] ${event}`, data ? compact(data) : ""),
  warn: (event, data) => console.error(`  [warn] ${event}`, data ? compact(data) : ""),
  error: (event, data) => console.error(`  [error] ${event}`, data ? compact(data) : ""),
  child: () => log,
};

function compact(data: Record<string, unknown>): string {
  const { error, err, ...rest } = data;
  const e = error ?? err;
  const tail = e instanceof Error ? ` ${e.message}` : "";
  const keys = Object.keys(rest);
  return keys.length ? `${JSON.stringify(rest)}${tail}` : tail;
}

interface CliArgs {
  caseId?: string;
  variant?: Variant;
}

function parseArgs(argv: readonly string[]): CliArgs {
  const args: CliArgs = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--case") args.caseId = argv[++i];
    else if (a === "--variant") {
      const v = argv[++i];
      if (v !== "baseline" && v !== "v6" && v !== "segmented")
        throw new Error(`--variant must be baseline|v6|segmented, got "${v}"`);
      args.variant = v;
    } else if (a === "--help" || a === "-h") {
      console.log(
        `online outcome gate\n  --case <id>     one of: ${ONLINE_CASES.map((c) => c.caseId).join(", ")}\n  --variant <v>   baseline | v6 | segmented\nModel: ${TIER.modelId} (key from env)`,
      );
      process.exit(0);
    } else if (a != null) throw new Error(`unknown arg "${a}"`);
  }
  return args;
}

async function runOne(testCase: OnlineCase, variant: Variant): Promise<GateMetrics> {
  const startedAt = Date.now();
  console.error(`\n[gate] ${testCase.caseId} · ${variant}`);
  const result = await runOnlineCase(testCase, variant, log);
  const gt = testCase.checkGroundTruth({
    finalAssistantText: result.finalAssistantText,
    turns: result.turns,
    allToolCalls: result.allToolCalls,
  });
  return {
    caseId: testCase.caseId,
    variant,
    outcomeCorrect: gt.outcomeCorrect && result.fatalError == null,
    criteria: result.fatalError
      ? [...gt.criteria, { name: "no fatal error", pass: false, detail: result.fatalError }]
      : gt.criteria,
    turns: result.turns.length,
    totalToolCalls: result.allToolCalls.length,
    viewTurnCalls: result.allToolCalls.filter((t) => t.toolName === "view_turn").length,
    contextLengthErrors: result.contextLengthErrors,
    fatalError: result.fatalError,
    durationMs: Date.now() - startedAt,
  };
}

function rate(ms: GateMetrics[], variant: Variant): number {
  const subset = ms.filter((m) => m.variant === variant);
  return subset.length ? subset.filter((m) => m.outcomeCorrect).length / subset.length : 0;
}

function pct(r: number): string {
  return `${(r * 100).toFixed(0)}%`;
}

function sumBy(ms: GateMetrics[], variant: Variant, f: (m: GateMetrics) => number): number {
  return ms.filter((m) => m.variant === variant).reduce((a, m) => a + f(m), 0);
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const cases = args.caseId ? [requireCase(args.caseId)] : ONLINE_CASES;
  const variants = args.variant ? [args.variant] : VARIANTS;

  const metrics: GateMetrics[] = [];
  for (const variant of variants) {
    for (const c of cases) metrics.push(await runOne(c, variant));
  }

  // ── Report ──────────────────────────────────────────────────────────────
  console.log(
    `\n${"case".padEnd(24)}${"variant".padEnd(10)}${"outcome".padEnd(9)}${"turns".padEnd(7)}${"tools".padEnd(7)}${"vturn".padEnd(7)}ctxErr`,
  );
  for (const m of metrics) {
    console.log(
      `${m.caseId.padEnd(24)}${m.variant.padEnd(10)}${(m.outcomeCorrect ? "PASS" : "FAIL").padEnd(9)}` +
        `${String(m.turns).padEnd(7)}${String(m.totalToolCalls).padEnd(7)}${String(m.viewTurnCalls).padEnd(7)}${m.contextLengthErrors}`,
    );
    for (const c of m.criteria.filter((x) => !x.pass))
      console.log(`    ✗ ${c.name}${c.detail ? ` — ${c.detail}` : ""}`);
  }

  // ── Gate verdict + long-horizon A/B ───────────────────────────────────────
  // Each candidate (v6, segmented) must clear the gate vs the baseline ceiling
  // (outcome ≥ baseline×0.95 AND zero contextLengthErrors). With both candidates
  // present, the higher outcome rate (tiebreak: fewer ctxErr, then fewer view_turn
  // recalls) is the long-horizon winner.
  const candidates = variants.filter((v): v is Exclude<Variant, "baseline"> => v !== "baseline");
  if (variants.includes("baseline") && candidates.length > 0) {
    const baselineRate = rate(metrics, "baseline");
    // The baseline is the decision-quality ceiling ONLY if it actually answered
    // correctly. If baselineRate is 0 (baseline broke / overflowed every case), the
    // ratio threshold collapses to `r >= 0` and any candidate would pass vacuously —
    // so the gate is INVALID, not a pass.
    const baselineValid = baselineRate > 0;
    console.log(`\n[gate] baseline outcome=${pct(baselineRate)} (decision-quality ceiling)`);
    if (!baselineValid) {
      console.log(`[gate] ⚠️ baseline outcome is 0% — ceiling invalid; gate cannot pass. Fix cases / provider first.`);
    }
    const summary = candidates.map((cand) => {
      const r = rate(metrics, cand);
      const ctx = sumBy(metrics, cand, (m) => m.contextLengthErrors);
      const vt = sumBy(metrics, cand, (m) => m.viewTurnCalls);
      const meetsOutcome = baselineValid && r >= baselineRate * PASS_RATIO;
      const pass = meetsOutcome && ctx === 0;
      console.log(
        `[gate] ${cand.padEnd(8)} outcome=${pct(r)} (≥ baseline×${PASS_RATIO}: ${meetsOutcome ? "✓" : "✗"})  ` +
          `ctxErr=${ctx} (${ctx === 0 ? "✓" : "✗"})  view_turn=${vt}  → ${pass ? "✅ PASS" : "❌ FAIL"}`,
      );
      return { cand, r, ctx, vt };
    });
    if (summary.length >= 2) {
      const ranked = [...summary].sort((a, b) => b.r - a.r || a.ctx - b.ctx || a.vt - b.vt);
      console.log(
        `[gate] long-horizon winner: ${ranked[0].cand} ` +
          `(outcome ${pct(ranked[0].r)}, ctxErr ${ranked[0].ctx}, view_turn ${ranked[0].vt})`,
      );
    }
  } else {
    console.log(`\n[gate] need baseline + ≥1 candidate for a verdict — run {baseline, v6, segmented}.`);
  }

  mkdirSync(RESULTS_DIR, { recursive: true });
  const path = join(RESULTS_DIR, `online-gate__${TIER.modelId.replace(/[^a-z0-9]/gi, "-")}.json`);
  writeFileSync(path, JSON.stringify({ model: TIER.modelId, metrics }, null, 2));
  console.log(`\n[gate] → ${path}`);
}

function requireCase(caseId: string): OnlineCase {
  const c = findOnlineCase(caseId);
  if (!c) throw new Error(`no case "${caseId}". available: ${ONLINE_CASES.map((x) => x.caseId).join(", ")}`);
  return c;
}

main().catch((err) => {
  console.error("[gate] FAILED:", err);
  process.exit(1);
});
