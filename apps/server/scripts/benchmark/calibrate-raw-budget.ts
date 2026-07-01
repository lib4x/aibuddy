/**
 * Offline RAW_WINDOW_BUDGET_RATIO calibrator (rolling read path).
 *
 * The ratio governs the read-path raw window (`pickReadAnchor`): floor =
 * `RAW_WINDOW_KEEP_TURNS`, ceiling = `trigger × RAW_WINDOW_BUDGET_RATIO`. Three
 * quantities depend on it, and ALL are deterministic functions of the per-turn
 * token sizes — no model, no DB, no agent loop:
 *
 *   1. Σ-change rate  = how often the read anchor advances across turns
 *                     = cross-turn prompt-cache boundary MISS rate (the whole
 *                       point of a budget window — bigger budget keeps more small
 *                       turns raw → Σ changes less often → fewer misses).
 *   2. raw-window tokens (p50/p95/max) — the size gate (must stay ≪ trigger so the
 *                       current turn's own steps have room).
 *   3. recency fidelity — the floor guarantees ≥ keepRawTurns most-recent turns
 *                       stay verbatim every turn (M6's "跨 turn 近因保真").
 *
 * This replays the EXACT production selection core (`countKeptRawTurns`) over a
 * corpus of per-turn token sequences — synthetic profiles by default, or real
 * transcript token-sequences via `--corpus <file.json>` (a `number[][]`, each
 * inner array = one task's completed-turn token sizes, oldest→newest).
 *
 * Outcome quality (does compression make the agent answer wrong) is NOT measured
 * here — it is ratio-insensitive (recency + no-overflow are what matter) and is
 * the separate, expensive online gate run once at the chosen ratio.
 *
 * Run:
 *   pnpm tsx apps/server/scripts/benchmark/calibrate-raw-budget.ts
 *   pnpm tsx apps/server/scripts/benchmark/calibrate-raw-budget.ts --window 200000 --ratios 0.1,0.25,0.4
 *   pnpm tsx apps/server/scripts/benchmark/calibrate-raw-budget.ts --corpus ./real-turns.json
 */

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { countKeptRawTurns } from "@zapvol/backend";

// ============================================================================
// Production budget constants — mirror packages/backend/src/agent/compaction/v1/
// {config.ts, budget.ts} defaults. Kept inline so the calibrator has zero deps
// on a running stack; if those defaults change, update here (or pass --trigger).
// ============================================================================
const INSTRUCTIONS_TOKENS_DEFAULT = 10_000;
const TOOLS_TOKENS_DEFAULT = 5_000;
const OUTPUT_RESERVED_TOKENS = 8_000;
const COMPACTION_TRIGGER_RATIO = 0.65; // wEff 的触发比例(见 config.ts)
const RAW_WINDOW_KEEP_TURNS_DEFAULT = 1;

function triggerFor(window: number): number {
  const wEff = window - INSTRUCTIONS_TOKENS_DEFAULT - TOOLS_TOKENS_DEFAULT - OUTPUT_RESERVED_TOKENS;
  return Math.max(0, Math.floor(wEff * COMPACTION_TRIGGER_RATIO));
}

const RESULTS_DIR = join(__dirname, "results");
const DEFAULT_RATIOS = [0.1, 0.15, 0.2, 0.25, 0.3, 0.4, 0.6];
const DEFAULT_WINDOW = 200_000;
const DEFAULT_TURNS = 60;

// ============================================================================
// Per-stream simulation — replays the production selection core turn by turn
// ============================================================================

export interface StreamSimResult {
  turns: number;
  /** Fraction of turn transitions where the read anchor advanced (= Σ changed = cache miss). */
  cacheMissRate: number;
  /** Fraction of turns that rendered a summary at all (rest were all-raw). */
  summaryPresentRate: number;
  rawTokensP50: number;
  rawTokensP95: number;
  rawTokensMax: number;
  avgKeptTurns: number;
  /** Turns where fewer than keepRawTurns most-recent turns stayed raw (must be 0). */
  recencyViolations: number;
}

/**
 * Replay one task's per-turn token sequence (oldest→newest) under one rawBudget.
 *
 * At the start of turn T+1, the first `T` turns are complete. The read picks an
 * anchor `keptₜ` turns back; turns `(T-keptₜ)+1 … T` stay raw. The anchor's
 * absolute index `T-keptₜ` advancing across consecutive turns = the Σ generation
 * changing = a prompt-cache boundary miss.
 */
export function simulateStream(
  turnTokens: readonly number[],
  opts: { keepRawTurns: number; rawBudget: number },
): StreamSimResult {
  const n = turnTokens.length;
  const rawSizes: number[] = [];
  const keptCounts: number[] = [];
  const anchorAbs: number[] = []; // turns 1..anchorAbs covered by Σ (0 = all raw, no Σ)
  let recencyViolations = 0;

  for (let t = 1; t <= n; t++) {
    // Completed turns visible = turnTokens[0 … t-1]; newest is index t-1.
    const kept = countKeptRawTurns(t, (i) => turnTokens[t - 1 - i], opts);
    keptCounts.push(kept);
    anchorAbs.push(t - kept);

    // raw window = the last `kept` turns.
    let raw = 0;
    for (let j = t - kept; j < t; j++) raw += turnTokens[j];
    rawSizes.push(raw);

    if (kept < Math.min(opts.keepRawTurns, t)) recencyViolations++;
  }

  // Cache miss = anchor advanced vs previous turn (Σ generation changed).
  let misses = 0;
  for (let t = 1; t < n; t++) if (anchorAbs[t] !== anchorAbs[t - 1]) misses++;
  const summaryPresent = anchorAbs.filter((a) => a > 0).length;

  return {
    turns: n,
    cacheMissRate: n > 1 ? misses / (n - 1) : 0,
    summaryPresentRate: n > 0 ? summaryPresent / n : 0,
    rawTokensP50: percentile(rawSizes, 0.5),
    rawTokensP95: percentile(rawSizes, 0.95),
    rawTokensMax: rawSizes.length ? Math.max(...rawSizes) : 0,
    avgKeptTurns: keptCounts.length ? keptCounts.reduce((a, b) => a + b, 0) / keptCounts.length : 0,
    recencyViolations,
  };
}

function percentile(xs: readonly number[], p: number): number {
  if (xs.length === 0) return 0;
  const sorted = [...xs].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.floor(p * sorted.length));
  return sorted[idx];
}

// ============================================================================
// Synthetic corpora — deterministic (seeded) per-turn token-size profiles
// ============================================================================

/** mulberry32 — tiny deterministic PRNG so runs are reproducible (no Math.random). */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Profile {
  name: string;
  description: string;
  gen: (turns: number) => number[];
}

const PROFILES: Profile[] = [
  {
    name: "chat-light",
    description: "many small turns (200–1500 tok) — light tool use / Q&A",
    gen: (turns) => {
      const r = rng(1);
      return Array.from({ length: turns }, () => 200 + Math.floor(r() * 1300));
    },
  },
  {
    name: "deep-react",
    description: "medium turns (1000–5000 tok) — sustained tool reasoning",
    gen: (turns) => {
      const r = rng(2);
      return Array.from({ length: turns }, () => 1000 + Math.floor(r() * 4000));
    },
  },
  {
    name: "tool-heavy",
    description: "small base (500–2500) with 15% large dumps (8k–16k tok)",
    gen: (turns) => {
      const r = rng(3);
      return Array.from({ length: turns }, () =>
        r() < 0.15 ? 8000 + Math.floor(r() * 8000) : 500 + Math.floor(r() * 2000),
      );
    },
  },
  {
    name: "bursty",
    description: "alternating tiny (150–400) and huge (10k–20k) turns",
    gen: (turns) => {
      const r = rng(4);
      return Array.from({ length: turns }, (_, i) =>
        i % 2 === 0 ? 150 + Math.floor(r() * 250) : 10000 + Math.floor(r() * 10000),
      );
    },
  },
];

// ============================================================================
// CLI
// ============================================================================

interface CliArgs {
  window: number;
  ratios: number[];
  keepRawTurns: number;
  turns: number;
  corpusPath?: string;
}

function parseArgs(argv: readonly string[]): CliArgs {
  const args: CliArgs = {
    window: DEFAULT_WINDOW,
    ratios: DEFAULT_RATIOS,
    keepRawTurns: RAW_WINDOW_KEEP_TURNS_DEFAULT,
    turns: DEFAULT_TURNS,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--window") args.window = Number(argv[++i]);
    else if (a === "--ratios") args.ratios = argv[++i].split(",").map((s) => Number(s.trim()));
    else if (a === "--keep") args.keepRawTurns = Number(argv[++i]);
    else if (a === "--turns") args.turns = Number(argv[++i]);
    else if (a === "--corpus") args.corpusPath = argv[++i];
    else if (a === "--help" || a === "-h") {
      printHelp();
      process.exit(0);
    } else if (a != null) throw new Error(`Unknown argument "${a}"`);
  }
  return args;
}

function printHelp(): void {
  console.log(`
Offline RAW_WINDOW_BUDGET_RATIO calibrator

  pnpm tsx apps/server/scripts/benchmark/calibrate-raw-budget.ts [options]

Options:
  --window <tok>    model context window (default ${DEFAULT_WINDOW}) → trigger=${triggerFor(DEFAULT_WINDOW)}
  --ratios a,b,c    ratio grid to sweep (default ${DEFAULT_RATIOS.join(",")})
  --keep <n>        RAW_WINDOW_KEEP_TURNS floor (default ${RAW_WINDOW_KEEP_TURNS_DEFAULT})
  --turns <n>       synthetic stream length (default ${DEFAULT_TURNS})
  --corpus <file>   JSON number[][] of real per-turn token sequences (overrides synthetic)

Reads nothing live — deterministic. Outcome quality is the separate online gate.
`);
}

interface CorpusEntry {
  name: string;
  description: string;
  streams: number[][];
}

function loadCorpus(args: CliArgs): CorpusEntry[] {
  if (args.corpusPath) {
    const raw = JSON.parse(readFileSync(args.corpusPath, "utf8")) as number[][];
    if (!Array.isArray(raw) || !raw.every((s) => Array.isArray(s) && s.every((n) => typeof n === "number"))) {
      throw new Error("--corpus must be a JSON number[][] (each inner array = one task's per-turn token sizes)");
    }
    return [{ name: "corpus", description: `${args.corpusPath} (${raw.length} streams)`, streams: raw }];
  }
  return PROFILES.map((p) => ({ name: p.name, description: p.description, streams: [p.gen(args.turns)] }));
}

/** Mean of a per-stream metric across a profile's streams. */
function meanBy(results: StreamSimResult[], pick: (r: StreamSimResult) => number): number {
  return results.length ? results.reduce((a, r) => a + pick(r), 0) / results.length : 0;
}

function main(): void {
  const args = parseArgs(process.argv.slice(2));
  const trigger = triggerFor(args.window);
  const corpus = loadCorpus(args);

  console.log(`\n[calibrate] window=${args.window} → trigger=${trigger} | keepRawTurns=${args.keepRawTurns}`);
  console.log(`[calibrate] ratios: ${args.ratios.join(", ")}`);

  const sizeCap = Math.floor(trigger * 0.5); // raw window should stay well under half of trigger
  const report: Record<string, unknown>[] = [];

  for (const entry of corpus) {
    console.log(`\n── profile: ${entry.name} — ${entry.description}`);
    console.log(
      `   ${"ratio".padEnd(7)}${"rawBudget".padEnd(11)}${"cacheMiss%".padEnd(12)}${"Σpresent%".padEnd(12)}` +
        `${"rawP50".padEnd(9)}${"rawP95".padEnd(9)}${"avgKept".padEnd(9)}recency`,
    );
    for (const ratio of args.ratios) {
      const rawBudget = Math.floor(trigger * ratio);
      const perStream = entry.streams.map((s) => simulateStream(s, { keepRawTurns: args.keepRawTurns, rawBudget }));
      const cacheMiss = meanBy(perStream, (r) => r.cacheMissRate);
      const sumPresent = meanBy(perStream, (r) => r.summaryPresentRate);
      const p50 = meanBy(perStream, (r) => r.rawTokensP50);
      const p95 = meanBy(perStream, (r) => r.rawTokensP95);
      const avgKept = meanBy(perStream, (r) => r.avgKeptTurns);
      const recencyViol = perStream.reduce((a, r) => a + r.recencyViolations, 0);
      const flag = p95 > sizeCap ? " ⚠over-cap" : "";

      console.log(
        `   ${String(ratio).padEnd(7)}${String(rawBudget).padEnd(11)}` +
          `${(cacheMiss * 100).toFixed(1).padEnd(12)}${(sumPresent * 100).toFixed(0).padEnd(12)}` +
          `${Math.round(p50).toString().padEnd(9)}${Math.round(p95).toString().padEnd(9)}` +
          `${avgKept.toFixed(2).padEnd(9)}${recencyViol === 0 ? "ok" : `✗${recencyViol}`}${flag}`,
      );

      report.push({
        profile: entry.name,
        ratio,
        rawBudget,
        cacheMissRate: cacheMiss,
        summaryPresentRate: sumPresent,
        rawTokensP50: p50,
        rawTokensP95: p95,
        avgKeptTurns: avgKept,
        recencyViolations: recencyViol,
        overSizeCap: p95 > sizeCap,
      });
    }
  }

  console.log(
    `\n[calibrate] read: lower cacheMiss% = better cache (fewer Σ changes); rawP95 must stay < ${sizeCap} (½ trigger).`,
  );
  console.log(`            sweet spot = lowest cacheMiss% whose rawP95 is still under-cap across all profiles.`);

  mkdirSync(RESULTS_DIR, { recursive: true });
  const path = join(RESULTS_DIR, `calibrate-raw-budget__w${args.window}.json`);
  writeFileSync(
    path,
    JSON.stringify({ window: args.window, trigger, sizeCap, keepRawTurns: args.keepRawTurns, report }, null, 2),
  );
  console.log(`\n[calibrate] → ${path}`);
}

main();
