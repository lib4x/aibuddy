/**
 * V4 Compaction Quality Benchmark — types.
 *
 * Defines the contract between a benchmark case (data + ground-truth checker)
 * and the harness (runner + metrics collector + reporter).
 *
 * See `.claude/design/compaction-v4-decision-log.md` §12.
 */

import type { ZapvolMessage } from "@zapvol/common";

// ============================================================================
// Variants — the 3 compaction strategies under test
// ============================================================================

export type Variant =
  | "baseline"  // A — no compaction at all (decision-quality ceiling)
  | "v2"        // B — V2 per-turn TurnReplacement (current production)
  | "v4";       // C — V4 decision-log

export const ALL_VARIANTS: readonly Variant[] = ["baseline", "v2", "v4"] as const;

// ============================================================================
// Case definition
// ============================================================================

/**
 * One benchmark case. Lives at `cases/<caseId>/case.ts`.
 *
 * Each case is a function so it can build setup state (seed messages, fixture
 * files) per-variant: the same case must run identically against all 3.
 */
export interface BenchmarkCase {
  /** Stable identifier — also the directory name. e.g. "c4-bug-investigation" */
  caseId: string;

  /** Short human description for reports. */
  description: string;

  /** Decision types this case primarily stresses (drives report breakdowns). */
  primaryDecisionTypes: readonly DecisionType[];

  /** Seed messages prepended to the task before the user prompt starts the agent loop. */
  buildSeedMessages?: () => ZapvolMessage[];

  /** The user prompt that kicks off the agent loop. */
  userPrompt: string;

  /** Max turns before the runner force-aborts (prevents runaway costs). */
  maxTurns: number;

  /** Verify the final state — returns whether ground truth was met. */
  checkGroundTruth: GroundTruthChecker;
}

export type DecisionType =
  | "tactical"
  | "strategic"
  | "recall"
  | "synthesis"
  | "completion";

// ============================================================================
// Ground truth checker
// ============================================================================

export interface GroundTruthInput {
  /** Final assistant message text (last turn's assistant.parts text content). */
  finalAssistantText: string;
  /** All assistant messages from the run, oldest → newest. */
  assistantMessages: ZapvolMessage[];
  /** All tool calls made in this run (cross-turn flat list). */
  allToolCalls: ToolCallTrace[];
  /** File system changes (path → operation), captured by harness fs sandbox. */
  fsChanges: ReadonlyMap<string, "created" | "modified" | "deleted">;
}

export interface ToolCallTrace {
  toolName: string;
  input: unknown;
  output: unknown;
  assistantId: string;
  turnIndex: number;
}

export interface GroundTruthResult {
  outcomeCorrect: boolean;
  /** Per-criterion pass/fail for diagnostic reports. */
  criteria: Array<{ name: string; pass: boolean; detail?: string }>;
}

export type GroundTruthChecker = (input: GroundTruthInput) => Promise<GroundTruthResult> | GroundTruthResult;

// ============================================================================
// Metrics
// ============================================================================

/**
 * Per-run metrics collected by the harness. Output to results/<runId>.json.
 *
 * Field semantics MUST match `.claude/design/compaction-v4-decision-log.md` §12.3.
 */
export interface QualityMetrics {
  caseId: string;
  variant: Variant;
  runId: string;
  startedAt: string;     // ISO
  durationMs: number;

  // -- Outcome --
  outcomeCorrect: boolean;
  groundTruthCriteria: GroundTruthResult["criteria"];
  turnsToCompletion: number;
  /** Cumulative LLM input + output across the whole run. */
  totalTokens: number;
  /** Estimated USD (model.input_price × input + model.output_price × output / 1M). */
  totalCost: number;

  // -- Decision-quality proxies --
  /** Same resourceKey called more than once across turns. */
  repeatToolCalls: number;
  /** Approaches the run recorded as `approach_failure` then later retried. V4 target: 0. */
  retriedFailedApproaches: number;
  /** view_turn invocations (V4 only). */
  recallToolUsage: number;
  /** Phase 6 throws (context_length_exceeded). */
  contextLengthErrors: number;

  // -- Efficiency --
  prefixTokensAvg: number;
  /** V4 only: avg tokens of the `## Decision Context` section in the prefix. */
  decisionContextTokens: number;
}

export interface RunSummary {
  runId: string;
  variant: Variant;
  caseResults: QualityMetrics[];
  startedAt: string;
  finishedAt: string;
  /** Aggregate over the case set for variant-vs-variant comparison. */
  aggregate: {
    outcomeCorrectRate: number;
    avgTurnsToCompletion: number;
    avgTotalTokens: number;
    avgPrefixTokens: number;
    sumRepeatToolCalls: number;
    sumRetriedFailedApproaches: number;
    sumContextLengthErrors: number;
  };
}

// ============================================================================
// AgentRunner — abstraction over the actual agent-loop invocation
//
// Decoupled so the harness can be unit-tested without wiring the full server
// stack (DB / MCP / sandbox / LLM). Real implementations land in `runners/`.
// ============================================================================

export interface AgentRunnerInput {
  taskId: string;
  variant: Variant;
  userPrompt: string;
  seedMessages?: readonly unknown[];
  maxTurns: number;
}

export interface AgentRunnerOutput {
  finalAssistantText: string;
  assistantMessages: readonly unknown[];
  allToolCalls: ToolCallTrace[];
  fsChanges: ReadonlyMap<string, "created" | "modified" | "deleted">;
  turnsToCompletion: number;
  totalTokens: number;
  totalCost: number;
  prefixTokensAvg: number;
  decisionContextTokens: number;
  contextLengthErrors: number;
  recallToolUsage: number;
  // The repeatToolCalls / retriedFailedApproaches metrics are computed
  // post-hoc by the driver from `allToolCalls` + audit table.
}

export interface AgentRunner {
  run(input: AgentRunnerInput): Promise<AgentRunnerOutput>;
}
