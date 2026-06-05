/**
 * V4 Compaction Quality Benchmark — driver.
 *
 * Loads one case, runs the agent loop (via injected `AgentRunner`) under one
 * variant, captures metrics, writes the JSON result to `results/<runId>.json`.
 *
 * `AgentRunner` is the abstraction over the actual agent execution — see
 * `runners/dry-run.ts` for the test stub and `runners/real.ts` for the
 * (deferred) full integration. Driver itself only knows the contract.
 */

import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import type {
  AgentRunner,
  BenchmarkCase,
  QualityMetrics,
  RunSummary,
  Variant,
} from "./types";
import { ALL_VARIANTS } from "./types";
import { getVariantConfig } from "./variants";

const RESULTS_DIR = join(__dirname, "results");

// ============================================================================
// Public entry
// ============================================================================

export async function runCase(
  testCase: BenchmarkCase,
  variant: Variant,
  runner: AgentRunner,
): Promise<QualityMetrics> {
  ensureResultsDir();

  const runId = `${testCase.caseId}__${variant}__${shortId()}`;
  const startedAt = new Date();
  const config = getVariantConfig(variant);

  console.log(`\n[bench] ${runId}`);
  console.log(`        variant: ${config.label}`);
  console.log(`        prompt:  ${truncate(testCase.userPrompt, 120)}`);

  const taskId = `bench-${testCase.caseId}-${shortId()}`;

  let runError: Error | null = null;
  let runOutput: Awaited<ReturnType<AgentRunner["run"]>> | null = null;

  try {
    runOutput = await runner.run({
      taskId,
      variant,
      userPrompt: testCase.userPrompt,
      seedMessages: testCase.buildSeedMessages?.(),
      maxTurns: testCase.maxTurns,
    });
  } catch (err) {
    runError = err instanceof Error ? err : new Error(String(err));
    console.error(`        ✗ runner threw: ${runError.message}`);
  }

  // Ground-truth check runs on whatever the runner produced (empty for failures
  // / dry-run); the checker decides what counts as success.
  const groundTruth = await testCase.checkGroundTruth({
    finalAssistantText: runOutput?.finalAssistantText ?? "",
    assistantMessages: runOutput?.assistantMessages ?? [],
    allToolCalls: runOutput?.allToolCalls ?? [],
    fsChanges: runOutput?.fsChanges ?? new Map(),
  });

  const finishedAt = new Date();
  const metrics: QualityMetrics = {
    caseId: testCase.caseId,
    variant,
    runId,
    startedAt: startedAt.toISOString(),
    durationMs: finishedAt.getTime() - startedAt.getTime(),

    outcomeCorrect: groundTruth.outcomeCorrect && runError == null,
    groundTruthCriteria: runError
      ? [...groundTruth.criteria, { name: "runner-did-not-throw", pass: false, detail: runError.message }]
      : groundTruth.criteria,
    turnsToCompletion: runOutput?.turnsToCompletion ?? 0,
    totalTokens: runOutput?.totalTokens ?? 0,
    totalCost: runOutput?.totalCost ?? 0,

    repeatToolCalls: 0, // computed post-hoc — see scoring.countRepeatToolCalls
    retriedFailedApproaches: 0, // requires audit table cross-reference
    recallToolUsage: runOutput?.recallToolUsage ?? 0,
    contextLengthErrors: runOutput?.contextLengthErrors ?? 0,

    prefixTokensAvg: runOutput?.prefixTokensAvg ?? 0,
    decisionContextTokens: runOutput?.decisionContextTokens ?? 0,
  };

  writeMetrics(runId, metrics);
  return metrics;
}

// ============================================================================
// Matrix runner — all variants × all cases
// ============================================================================

export async function runMatrix(
  cases: BenchmarkCase[],
  runner: AgentRunner,
  variants: readonly Variant[] = ALL_VARIANTS,
): Promise<RunSummary[]> {
  const summaries: RunSummary[] = [];

  for (const variant of variants) {
    const variantStart = new Date();
    const caseResults: QualityMetrics[] = [];

    for (const c of cases) {
      const result = await runCase(c, variant, runner);
      caseResults.push(result);
    }

    summaries.push({
      runId: shortId(),
      variant,
      caseResults,
      startedAt: variantStart.toISOString(),
      finishedAt: new Date().toISOString(),
      aggregate: aggregate(caseResults),
    });
  }

  writeSummary(summaries);
  return summaries;
}

function aggregate(results: QualityMetrics[]): RunSummary["aggregate"] {
  if (results.length === 0) {
    return {
      outcomeCorrectRate: 0,
      avgTurnsToCompletion: 0,
      avgTotalTokens: 0,
      avgPrefixTokens: 0,
      sumRepeatToolCalls: 0,
      sumRetriedFailedApproaches: 0,
      sumContextLengthErrors: 0,
    };
  }
  const n = results.length;
  return {
    outcomeCorrectRate: results.filter((r) => r.outcomeCorrect).length / n,
    avgTurnsToCompletion: avg(results.map((r) => r.turnsToCompletion)),
    avgTotalTokens: avg(results.map((r) => r.totalTokens)),
    avgPrefixTokens: avg(results.map((r) => r.prefixTokensAvg)),
    sumRepeatToolCalls: sum(results.map((r) => r.repeatToolCalls)),
    sumRetriedFailedApproaches: sum(results.map((r) => r.retriedFailedApproaches)),
    sumContextLengthErrors: sum(results.map((r) => r.contextLengthErrors)),
  };
}

// ============================================================================
// Helpers
// ============================================================================

function ensureResultsDir(): void {
  mkdirSync(RESULTS_DIR, { recursive: true });
}

function writeMetrics(runId: string, metrics: QualityMetrics): void {
  const path = join(RESULTS_DIR, `${runId}.json`);
  writeFileSync(path, JSON.stringify(metrics, null, 2));
  console.log(`        → ${path}`);
}

function writeSummary(summaries: RunSummary[]): void {
  const path = join(RESULTS_DIR, `summary__${shortId()}.json`);
  writeFileSync(path, JSON.stringify(summaries, null, 2));
  console.log(`\n[bench] summary → ${path}`);
}

function shortId(): string {
  return randomUUID().split("-")[0];
}

function truncate(s: string, n: number): string {
  return s.length > n ? `${s.slice(0, n)}…` : s;
}

function avg(xs: number[]): number {
  return xs.length === 0 ? 0 : sum(xs) / xs.length;
}

function sum(xs: number[]): number {
  return xs.reduce((a, b) => a + b, 0);
}
