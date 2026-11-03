/**
 * Admin evaluation overview — rule-based agent quality metrics aggregated from runtime
 * telemetry (task verdicts, per-step info, feedback, model usage). No LLM judge involved:
 * every number here is derived from persisted facts.
 *
 * Cohort: tasks CREATED inside the window (UTC days). Every metric — turns, feedback, cost —
 * belongs to its task's creation day, so a task never moves between buckets.
 */

// ── LLM-judge results ─────────────────────────────────────────────────────────

export type TaskEvalVerdict = "passed" | "partial" | "failed";
export type TaskEvalSource = "auto_judge" | "human";

/** One judge verdict stored in `task_eval`. */
export interface TaskEvalResult {
  verdict: TaskEvalVerdict;
  /** 0–1 judge self-reported confidence; lower when context is sparse. */
  confidence: number;
  reason: string | null;
  modelId: string;
  /** epoch ms */
  judgedAt: number;
  source: TaskEvalSource;
}

/** Aggregate judge coverage for the current evaluation window. */
export interface EvaluationJudgeStats {
  /** Settled tasks in the window that have a verdict. */
  judged: number;
  /** judged / settled * 100; null when settled = 0. */
  coverage: number | null;
  passedRate: number | null;
  partialRate: number | null;
  failedRate: number | null;
}

/** Which tasks enter the cohort: user-initiated, schedule-fired, or both. */
export type EvaluationSource = "all" | "manual" | "scheduled";

/** Headline metrics for one window. Rates are percentages (0–100); null when the denominator is 0. */
export interface EvaluationKpis {
  /** Tasks created in the window. */
  tasks: number;
  /** Of those, tasks no longer active (terminal verdict reached) — the rate denominator. */
  settled: number;
  /** Settled tasks that completed without a 👎 on any reply. */
  successRate: number | null;
  /** Settled tasks where a human had to step in (clarify / approve / abort / 👎). */
  interventionRate: number | null;
  /** 👎 share among rated assistant replies. */
  negativeFeedbackRate: number | null;
  /** Rated assistant replies / all assistant replies — how much the feedback rate can be trusted. */
  feedbackCoverage: number | null;
  /** Rated assistant replies — the sample size behind `negativeFeedbackRate`. */
  ratedReplies: number;
  /** Model cost (USD, current price table) / tasks. Includes in-task overhead (compaction, titles…). */
  costPerTask: number | null;
  /** P95 wall time of one turn (sum of its step durations), ms. */
  turnP95Ms: number | null;
  /** LLM-judged pass rate among settled tasks that have a judge verdict (null when none judged). */
  judgeSuccessRate: number | null;
  /** What fraction of settled tasks have been judged (0–100); drives display threshold. */
  judgeCoverage: number | null;
}

export interface EvaluationDailyPoint {
  /** UTC YYYY-MM-DD */
  date: string;
  tasks: number;
  settled: number;
  successRate: number | null;
  interventionRate: number | null;
  costPerTask: number | null;
  turnP95Ms: number | null;
  /** Today: many tasks are still running, so the point is not final yet. */
  pending: boolean;
}

/** Intervention reasons, counted over settled tasks (one task may carry several). */
export interface EvaluationInterventions {
  intervened: number;
  settled: number;
  reasons: {
    /** Agent asked the user a clarifying question (ask_user_question). */
    clarify: number;
    /** Agent paused for a human confirmation (confirm / gate / draft_schedule). */
    approval: number;
    /** User stopped the run. */
    userAbort: number;
    /** User rated a reply 👎. */
    negativeFeedback: number;
  };
}

export interface EvaluationStepBin {
  /** "1".."10", last bin "11+" */
  label: string;
  turns: number;
}

export interface EvaluationTrajectory {
  turns: number;
  avgSteps: number | null;
  avgToolCalls: number | null;
  /** Turns whose last step ended with length / error / content-filter, %. */
  abnormalFinishRate: number | null;
  bins: EvaluationStepBin[];
  /** Tasks where any turn had the same tool called 3+ times — a proxy for stuck loops. */
  loopedTasks: number;
  /** loopedTasks / settled, %. */
  loopRate: number | null;
}

export interface EvaluationToolUsage {
  name: string;
  calls: number;
}

export interface EvaluationLatency {
  turnP50Ms: number | null;
  turnP95Ms: number | null;
  stepP50Ms: number | null;
  stepP95Ms: number | null;
}

export interface EvaluationCostSlice {
  /** model_usage.source (task / subagent / compaction / title / memory …) */
  source: string;
  cost: number;
}

/**
 * Performance breakdown by agent configuration version (instructions hash × model).
 * Versions are ordered newest-first; the most recent is "current".
 * Hash = first 12 hex chars of MD5(instructions) — stable identity across restarts.
 */
export interface ConfigVersionBreakdown {
  /** First 12 hex chars of MD5(instructions). "unknown" when no budget snapshot recorded. */
  hash: string;
  /** Auto-assigned label: "v1" = oldest in window, "vN" = most recent (current). */
  label: string;
  modelSlug: string | null;
  tasks: number;
  settled: number;
  successRate: number | null;
  judgeSuccessRate: number | null;
  judgeCoverage: number | null;
  /** Epoch ms of the most recently created task with this config in the window. */
  latestTaskAt: number;
}

export interface EvaluationOverview {
  days: number;
  source: EvaluationSource;
  current: EvaluationKpis;
  /** Same-length window right before `current` — the baseline for deltas. */
  previous: EvaluationKpis;
  daily: EvaluationDailyPoint[];
  interventions: EvaluationInterventions;
  trajectory: EvaluationTrajectory;
  /** Most-called tools in the current window, descending. */
  tools: EvaluationToolUsage[];
  totalToolCalls: number;
  latency: EvaluationLatency;
  costBySource: EvaluationCostSlice[];
  costByModel: { modelId: string; cost: number }[];
  /** Model ids seen in usage but missing from the price table — their cost counts as 0. */
  unpricedModels: string[];
  /** LLM-judge coverage for the current window. Null when the table is empty. */
  judgeStats: EvaluationJudgeStats | null;
  /** Performance by agent config version (instructions hash × model), newest first.
   *  Empty when no tasks in the window have budget snapshots with instructions. */
  configVersions: ConfigVersionBreakdown[];
}

/**
 * Drill-down: which cohort tasks sit behind a number. Each signal matches the same definition
 * as the metric it is opened from, so the list and the KPI always agree.
 */
export type EvaluationSignal =
  /** Settled but not counted as success (failed / aborted / interrupted / 👎). */
  | "unsuccessful"
  | "intervened"
  | "clarify"
  | "approval"
  | "userAbort"
  | "negativeFeedback"
  /** Some turn ended with length / error / content-filter. */
  | "abnormalFinish"
  /** Task had a turn where the same tool was called 3+ times (stuck-loop proxy). */
  | "loop"
  /** Above-median cost tasks (top ~50% by spend). */
  | "costly"
  /** Above-median latency tasks (top ~50% by slowest turn). */
  | "slow";

export interface EvaluationTaskRow {
  id: string;
  title: string | null;
  /** epoch ms */
  createdAt: number;
  scheduled: boolean;
  /** Terminal verdict (completed / failed / aborted / interrupted); null while active. */
  finishReason: string | null;
  isActive: boolean;
  turns: number;
  steps: number;
  /** Slowest turn, ms (sum of its step durations). */
  maxTurnMs: number | null;
  /** Model cost in USD; null when nothing metered or the model is unpriced. */
  cost: number | null;
  /** Every signal this task matches — lets the list show why a task is there. */
  signals: EvaluationSignal[];
  /** Judge verdict if one exists; null when the task hasn't been judged yet. */
  evalResult: TaskEvalResult | null;
}

export interface EvaluationTaskList {
  signal: EvaluationSignal;
  /** Total matching tasks (the list itself is capped). */
  total: number;
  items: EvaluationTaskRow[];
}

/** Drill-down for one config version (hash × model). */
export interface EvaluationVersionTaskList {
  configHash: string;
  modelSlug: string | null;
  total: number;
  items: EvaluationTaskRow[];
}

// ── Deep run evaluation (long-horizon, per-turn + task-level LLM judge) ──────

export type RunTurnKind =
  | "new-task"
  | "continue"
  | "same-question"
  | "clarify-reply"
  | "decision-reply"
  | "correction"
  | "new-question";

export type RunTurnVerdict = "pass" | "partial" | "fail";

export type RunEvalStatus = "pending" | "done" | "error";

export interface TaskRunEvalStep {
  index: number;
  tools: string[];
  finishReason: string | null;
  inputTokens: number;
  outputTokens: number;
  durationMs: number | null;
}

export interface TaskRunEvalTurn {
  messageId: string;
  turnIndex: number;
  userPrompt: string | null;
  at: number | null;
  kind: RunTurnKind;
  verdict: RunTurnVerdict;
  costUsd: number | null;
  note: string | null;
  milestoneLabel: string | null;
  intervention: { reason: string; recovery: string } | null;
  steps: TaskRunEvalStep[];
}

export interface TaskRunMilestone {
  id: string;
  name: string;
  turnRange: [number, number];
  achieved: boolean;
  note?: string;
}

export interface TaskRunHealthMetric {
  id: string;
  value: string;
  level: "ok" | "warn" | "bad";
  note: string;
}

export interface TaskRunCostSlice {
  label: string;
  cost: number;
}

export interface TaskRunFinding {
  kind: "process" | "cost" | "risk" | "action";
  text: string;
}

export interface TaskRunEvalRubric {
  instruction: number;
  factuality: number;
  completeness: number;
  efficiency: number;
  safety: number;
}

/** Full deep evaluation for one task. Status "pending" means the judge is still running. */
export interface TaskRunEvalDetail {
  taskId: string;
  taskTitle: string | null;
  taskStatus: string | null;
  taskCreatedAt: number;
  totalCostUsd: number | null;
  status: RunEvalStatus;
  judgeScore: number | null;
  rubric: TaskRunEvalRubric | null;
  turns: TaskRunEvalTurn[];
  milestones: TaskRunMilestone[];
  health: TaskRunHealthMetric[];
  costByPhase: TaskRunCostSlice[];
  findings: TaskRunFinding[];
  judgedAt: number | null;
  modelId: string | null;
  errorMessage: string | null;
  /** Evidence-linked review; null for evaluations created before this feature. */
  evidenceReview?: TaskEvidenceReview | null;
}

export interface TaskEvaluationEvidence {
  id: string;
  kind: "requirement" | "reply" | "tool-result" | "delivery" | "artifact" | "failure";
  text: string;
  messageId: string | null;
  stepIndex: number | null;
  truncated: boolean;
}

/** Bounded source material. A snapshot hash identifies content, not a success verdict. */
export interface TaskEvaluationSnapshot {
  taskId: string;
  snapshotId: string;
  capturedAt: number;
  isActive: boolean;
  items: TaskEvaluationEvidence[];
  omitted: boolean;
}

export interface TaskEvidenceCriterion {
  id: string;
  requirementId: string;
  requirementQuote: string;
  condition: string;
  status: "met" | "unmet" | "unknown";
  evidenceIds: string[];
  failureIds: string[];
  rationale: string;
  nextAction: string;
  verification: string;
}

export interface TaskEvidenceReview {
  snapshot: TaskEvaluationSnapshot;
  /** Extracted by the model, not confirmed acceptance conditions. */
  criteria: TaskEvidenceCriterion[];
}
