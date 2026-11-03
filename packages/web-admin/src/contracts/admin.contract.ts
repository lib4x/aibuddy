import type {
  AdminCreateMcpServerInput,
  AdminCreateUserInput,
  AdminMcpTestResult,
  AdminSystemMcpServer,
  AdminSystemSkill,
  AdminTaskUsageOverview,
  AdminTestMcpServerInput,
  AdminUpdateMcpServerInput,
  AdminUsersQuery,
  AppSettings,
  CompactionEval,
  EvaluationOverview,
  EvaluationSignal,
  EvaluationSource,
  EvaluationTaskList,
  EvaluationVersionTaskList,
  MessageData,
  SkillDetail,
  SkillMetaPatch,
  SkillSyncResult,
  SkillSyncStatus,
  StudioCase,
  StudioDocument,
  StudioPreviewResult,
  StudioSpec,
  TaskBudgetSnapshot,
  TaskEvalResult,
  TaskEvaluationSnapshot,
  TaskLoadout,
  TaskRunEvalDetail,
  UpdateAppSettingsInput,
} from "@aibuddy/common";

export interface AdminUserItem {
  id: string;
  email: string;
  username: string | null;
  name: string | null;
  avatar: string | null;
  isVerified: boolean;
  roles: string[];
  tier: string;
  authProvider: string | null;
  taskCount: number;
  createdAt: string;
  lastLoginAt: string | null;
}

export interface PaginatedResult<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

export interface AdminScheduleListItem {
  id: string;
  name: string;
  kind: "new_task" | "continuation";
  cronExpr: string;
  cronPreset: "hourly" | "daily" | "weekly" | "monthly" | "interval" | "custom";
  timezone: string;
  enabled: boolean;
  nextRunAt: number;
  lastRunAt: number | null;
  lastStatus: "success" | "failed" | "skipped_quota" | "skipped_disabled" | null;
  lastError: string | null;
  failureCount: number;
  failureThreshold: number | null;
  runsRemaining: number | null;
  createdAt: number;
  user: { id: string; email: string; name: string | null } | null;
  /** Model the fired task binds — the schedule's execution config. Null on continuation. */
  modelSlug: string | null;
}

export interface AdminScheduleStats {
  total: number;
  enabled: number;
  disabled: number;
  failing: number;
  stuck: number;
  continuation: number;
}

export interface AdminScheduleRunsByDay {
  /** UTC-bucketed YYYY-MM-DD */
  day: string;
  success: number;
  failed: number;
  skipped_quota: number;
  skipped_disabled: number;
  total: number;
}

export interface AdminSchedulesQuery {
  page?: number;
  pageSize?: number;
  search?: string;
  enabled?: boolean;
  status?: "success" | "failed" | "skipped_quota" | "skipped_disabled";
  kind?: "new_task" | "continuation";
  stuck?: boolean;
}

export type AdminTaskStatus = "running" | "awaiting_input" | "completed" | "failed" | "aborted" | "interrupted";

export interface AdminTaskListItem {
  id: string;
  title: string | null;
  status: AdminTaskStatus;
  isActive: boolean;
  messageCount: number;
  totalTokens: number;
  modelSlug: string | null;
  scheduleId: string | null;
  createdAt: number;
  updatedAt: number;
  awaitingUserInputAt: number | null;
  user: { id: string; email: string; name: string | null } | null;
  /** Admin-curated benchmark flag. */
  isBenchmark: boolean;
  /** Most recent LLM judge verdict for this task, or null if not yet judged. */
  evalVerdict: string | null;
}

export interface AdminTaskStats {
  total: number;
  running: number;
  awaitingInput: number;
  failed24h: number;
  scheduled: number;
  tokens24h: number;
}

export interface AdminTaskRunsByDay {
  /** UTC-bucketed YYYY-MM-DD */
  day: string;
  completed: number;
  failed: number;
  aborted: number;
  active: number;
  total: number;
}

export interface AdminTasksQuery {
  page?: number;
  pageSize?: number;
  search?: string;
  status?: AdminTaskStatus;
  scheduled?: boolean;
  benchmark?: boolean;
}

export interface AdminTaskUsage {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  /** Cache hits (cheap reads) + cache creation (costly writes), summed from step telemetry. */
  cacheReadTokens: number;
  cacheWriteTokens: number;
  reasoningTokens: number;
}

export interface AdminTaskStep {
  stepIndex: number;
  /** The assistant message (turn) these steps belong to — all steps of one turn
   *  share it. Boundary between message ids = a new turn, where the chart segments
   *  the timeline and folds the idle gap. Null for legacy rows. */
  messageId: string | null;
  model: string | null;
  finishReason: string | null;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  reasoningTokens: number;
  cacheReadTokens: number;
  cacheCreationTokens: number;
  predictedTokens: number | null;
  /** Char estimate of this step's tool-execution results — the only estimated part of the
   *  prediction (it feeds the next step's predicted). Null when unavailable. */
  toolResultTokensEst: number | null;
  /** Tokens shed by this step's compaction, derived on read (predicted − compacted, or the
   *  legacy stored value for pre-0022 rows). 0 when no compaction fired. */
  compactionSavedTokens: number;
  /** Raw post-compaction size (null unless a reduce fired): the reduce landing = estimated
   *  effective input, checked against the billed input for the estimate error and used as the
   *  drop's landing. The pre-compaction peak reuses `predictedTokens`. Null for pre-0022 rows. */
  compactedTokens: number | null;
  reminderFired: boolean;
  activeToolCount: number | null;
  toolCallCount: number;
  toolNames: string[];
  durationMs: number | null;
  /** Wall-clock instant the step began (prepareStep entry). Null for legacy rows
   *  or steps the SDK ran without a prepareStep call. Drives the token-trend
   *  chart's real-time x-axis; when null the chart falls back to step ordinals. */
  startedAt: number | null;
  createdAt: number;
}

export interface AdminSubagentRun {
  id: string;
  agentType: string;
  modelId: string;
  steps: number;
  totalTokens: number;
  status: string;
  startedAt: number | null;
  completedAt: number | null;
  createdAt: number;
}

export interface AdminTaskDetail {
  id: string;
  title: string | null;
  status: AdminTaskStatus;
  isActive: boolean;
  messageCount: number;
  modelSlug: string | null;
  modelProvider: string | null;
  scheduleId: string | null;
  lastFinishReason: "completed" | "failed" | "aborted" | "interrupted" | null;
  createdAt: number;
  updatedAt: number;
  lastMessageAt: number | null;
  awaitingUserInputAt: number | null;
  user: { id: string; email: string; name: string | null } | null;
  usage: AdminTaskUsage;
  /** Counts only — step / subagent rows are fetched lazily per-tab. */
  stepCount: number;
  subagentCount: number;
  /** Latest compaction-budget snapshot (context window + trigger line). Null for
   *  legacy tasks recorded before this telemetry existed. */
  budget: TaskBudgetSnapshot | null;
  /** LLM judge verdict for this task, if one has been computed. */
  evalResult: TaskEvalResult | null;
  /** Admin-curated benchmark flag — true when this task is marked as a gold-standard example. */
  isBenchmark: boolean;
}

// --- Context tab: raw-vs-compacted assembly (v3 compaction inspection) -------

export type AdminContextPartState = "kept" | "trimmed" | "llm" | "dropped" | "folded";

/** One conversation part: its raw form + what compaction turned it into. */
export interface AdminContextPart {
  /** Content-addressed key (`t:*` / `c:*` / `e:*`). */
  key: string;
  by: "tool" | "content" | "ephemeral";
  role: "user" | "assistant";
  type: string;
  toolName: string | null;
  /** Original content (diff left) — always present, from the durable message log. */
  rawText: string;
  rawTokens: number;
  state: AdminContextPartState;
  /** Post-compaction content (diff right); empty when `folded` (see taskContext). */
  compactedText: string;
  compactedTokens: number;
  offloadRef: string | null;
  /** Whether this part is active (compacted) as of the currently selected pass — CUMULATIVE: selecting a
   *  pass marks every reduction applied through it, not just that pass's own delta, so an earlier
   *  pass's reductions keep their highlight when you step forward. False at latest/no pass (overview). */
  activeThroughPass: boolean;
  /** Persisted LLM-as-judge verdict (admin evaluated this compaction and it was saved to the snapshot);
   *  null when never evaluated. Only trim/llm/drop parts can carry one. */
  eval: CompactionEval | null;
}

/** One generation of the rolling Task Context summary. */
export interface AdminContextSummaryGen {
  /** Snapshot store key (`summary:<coverage>`) — this generation's stable identity and the target
   *  of its per-fold evaluate action (symmetric with a part's `key`). */
  key: string;
  seq: number;
  coverage: string;
  content: string;
  reducedTokens: number;
  /** Persisted LLM-as-judge verdict on this fold (folded source parts → summary); null when never
   *  evaluated (symmetric with a part's `eval`). */
  eval: CompactionEval | null;
}

export interface AdminContextToolReduction {
  toolCallId: string;
  toolName: string | null;
  rawTokens: number;
  compactedTokens: number;
  method: "trim" | "llm" | "drop";
}

export interface AdminContextInspection {
  reductions: Record<AdminContextPartState, number>;
  metrics: { rawTokens: number; compactedTokens: number; savedTokens: number; savedPct: number };
  /** Latest summary generation (the folded Task Context prefix), or null. */
  taskContext: AdminContextSummaryGen | null;
  /** Summary iteration chain, newest first (includes the current generation). */
  summaryChain: AdminContextSummaryGen[];
  parts: AdminContextPart[];
  toolReductions: AdminContextToolReduction[];
}

/** One compaction pass = a step where compaction minted snapshots. The navigator's unit — the admin
 *  steps through compaction *events* (1st, 2nd, …) to see what each pass changed. */
export interface AdminCompactionPass {
  /** 1-based pass ordinal (1st compaction, 2nd, …). */
  index: number;
  /** Chronological step ordinal (1-based) this pass fired at — pass as `step` to select it. */
  step: number;
  messageId?: string | null;
  stepIndex?: number;
  changedKeys?: string[];
  /** Context size before this pass compacted (pre-compaction peak). Null when telemetry is missing.
   *  `before → after` is the pass's effect; the shed amount is `before − after`. */
  beforeTokens: number | null;
  /** Context size after this pass compacted (the reduce landing). Null when telemetry is missing. */
  afterTokens: number | null;
  /** Part reductions minted this pass, by method. */
  trimmed: number;
  llm: number;
  dropped: number;
  /** Summary generation (seq) minted this pass, or null when no fold happened this pass. */
  foldedGen: number | null;
}

export interface AdminTaskContext {
  /** Whether the task has durable compaction snapshots to diff. Legacy tasks without
   *  any snapshot report false. */
  supported: boolean;
  /** The step ordinal the selected pass fired at (its key, not a division axis); null = latest/full
   *  state. Navigation is by pass, not step. */
  atStep: number | null;
  /** Compaction passes, ascending — the navigator's stops. Empty for legacy tasks whose snapshots
   *  carry no origin. */
  passes: AdminCompactionPass[];
  budget: TaskBudgetSnapshot | null;
  inspection: AdminContextInspection | null;
  /** Uncompressed conversation, available even without durable compression snapshots. */
  transcript?: AdminContextInspection;
  messages?: MessageData[];
}

export interface AdminSessionItem {
  id: string;
  createdAt: string;
  /** "Last seen" — better-auth bumps this on each authenticated request. */
  lastSeenAt: string;
  expiresAt: string;
  ipAddress: string | null;
  userAgent: string | null;
}

export interface AdminCreditLedgerEntry {
  id: string;
  type: string;
  amount: number;
  balanceAfter: number;
  description: string | null;
  createdAt: string;
}

export interface AdminUserCredits {
  balance: number;
  periodStart: string;
  periodEnd: string | null;
  ledger: {
    items: AdminCreditLedgerEntry[];
    total: number;
    page: number;
    pageSize: number;
  };
}

export interface AdminActivityCounts {
  tasks: number;
  activeTasks: number;
  schedules: number;
  enabledSchedules: number;
  chatsCreated: number;
}

export interface AdminRecentTask {
  id: string;
  status: AdminTaskStatus;
  title: string | null;
  isActive: boolean;
  messageCount: number;
  createdAt: string;
  lastMessageAt: string | null;
}

export interface AdminActivitySummary {
  counts: AdminActivityCounts;
  tasks: {
    items: AdminRecentTask[];
    total: number;
    page: number;
    pageSize: number;
  };
}

export interface AdminInvitationCode {
  id: string;
  code: string;
  type: string;
  maxUses: number;
  currentUses: number;
  expiresAt: string | null;
  isActive: boolean;
  note: string | null;
  createdAt: string;
  usageCount: number;
}

// ── Analytics ──────────────────────────────────────────────────────────────

export type AdminAnalyticsPeriod = "today" | "7d" | "30d";

export interface AdminAnalyticsSummary {
  totalTasks: number;
  totalTasksDelta: number;
  activeUsers: number;
  activeUsersDelta: number;
  totalTokens: number;
  totalTokensDelta: number;
  avgTokensPerTask: number;
  avgTokensPerTaskDelta: number;
}

export interface AdminAnalyticsTokenPoint {
  /** "HH:00" for today, "MM/DD" for 7d/30d */
  hour: string;
  input: number;
  output: number;
}

export interface AdminAnalyticsModelDistribution {
  model: string;
  tokens: number;
  tasks: number;
}

export interface AdminAnalyticsTopUser {
  name: string;
  email: string;
  tasks: number;
  tokens: number;
}

export interface AdminAnalyticsDailyTrend {
  /** "MM/DD" */
  date: string;
  tasks: number;
  users: number;
}

export interface AdminAnalyticsAgentUsage {
  agentType: string;
  executions: number;
  tokens: number;
}

export interface AdminClient {
  // Users
  createUser(input: AdminCreateUserInput): Promise<{ id: string }>;
  listUsers(params?: Partial<AdminUsersQuery>): Promise<PaginatedResult<AdminUserItem>>;
  updateUser(id: string, data: { name?: string; isVerified?: boolean; roles?: string[]; tier?: string }): Promise<void>;
  getUser(id: string): Promise<AdminUserItem>;

  // User detail — sessions / credits / activity
  listUserSessions(id: string, page?: number, pageSize?: number): Promise<PaginatedResult<AdminSessionItem>>;
  revokeUserSession(id: string, sessionId: string): Promise<void>;
  revokeAllUserSessions(id: string): Promise<{ revoked: number }>;
  getUserCredits(id: string, page?: number, pageSize?: number): Promise<AdminUserCredits>;
  adjustUserCredits(id: string, data: { amount: number; description: string }): Promise<{ credits: number }>;
  getUserActivitySummary(id: string, page?: number, pageSize?: number): Promise<AdminActivitySummary>;

  // Models
  listModels(): Promise<unknown[]>;
  createModel(data: Record<string, unknown>): Promise<{ id: string; slug: string; name: string }>;
  updateModel(id: string, data: Record<string, unknown>): Promise<{ id: string; slug: string; name: string }>;
  deleteModel(id: string): Promise<void>;
  lookupModel(openRouterId: string): Promise<Record<string, unknown>>;

  // Tier Configs
  listTierConfigs(): Promise<unknown[]>;
  updateTierConfig(tier: string, data: Record<string, unknown>): Promise<void>;

  // Global app settings (deployment-wide defaults server-created tasks bind)
  getSettings(): Promise<AppSettings>;
  updateSettings(data: UpdateAppSettingsInput): Promise<AppSettings>;

  // Invitation Codes
  listInvitationCodes(): Promise<AdminInvitationCode[]>;
  createInvitationCodes(data: {
    count: number;
    type?: string;
    maxUses?: number;
    expiresAt?: string;
    note?: string;
  }): Promise<unknown[]>;
  updateInvitationCode(id: string, data: { isActive?: boolean; note?: string }): Promise<void>;

  // Credits
  adjustCredits(data: { userId: string; amount: number; description: string }): Promise<{ credits: number }>;

  // Subscriptions
  setSubscription(data: { userId: string; tier: string; source?: string; expiresAt?: string }): Promise<void>;

  testSystemMcpServer(data: AdminTestMcpServerInput): Promise<AdminMcpTestResult>;

  // MCP Servers (system)
  listSystemMcpServers(): Promise<AdminSystemMcpServer[]>;
  createSystemMcpServer(data: AdminCreateMcpServerInput): Promise<{ id: string; name: string }>;
  updateSystemMcpServer(id: string, data: AdminUpdateMcpServerInput): Promise<void>;

  // Schedules (oversight only — full CRUD belongs to per-user routes)
  listSchedules(params?: AdminSchedulesQuery): Promise<PaginatedResult<AdminScheduleListItem>>;
  getScheduleStats(): Promise<AdminScheduleStats>;
  getScheduleRunsByDay(days: number): Promise<AdminScheduleRunsByDay[]>;
  forceDisableSchedule(id: string, reason?: string): Promise<void>;

  // Tasks (oversight; evidence/message inspection is lazy and task-scoped).
  listTasks(params?: AdminTasksQuery): Promise<PaginatedResult<AdminTaskListItem>>;
  getTaskStats(): Promise<AdminTaskStats>;
  getTaskUsageOverview(days: number): Promise<AdminTaskUsageOverview>;
  getTaskRunsByDay(days: number): Promise<AdminTaskRunsByDay[]>;
  getTaskDetail(id: string): Promise<AdminTaskDetail>;
  /** Lazy — fetched when the Steps tab opens. */
  getTaskSteps(id: string): Promise<AdminTaskStep[]>;
  /** Lazy — fetched when the Subagents tab opens. */
  getTaskSubagents(id: string): Promise<AdminSubagentRun[]>;
  /** Lazy — the assembled system prompt + tool set; fetched when the Loadout tab opens. */
  getTaskLoadout(id: string): Promise<TaskLoadout>;
  /** Lazy — the Context tab's raw-vs-compacted view; `step` time-travels the cutoff. */
  getTaskContext(id: string, step?: number): Promise<AdminTaskContext>;
  forceAbortTask(id: string, reason?: string): Promise<void>;
  requestTaskJudge(id: string): Promise<TaskEvalResult>;
  setTaskBenchmark(id: string, value: boolean): Promise<void>;

  // Evaluations (rule-based agent quality, aggregated from runtime telemetry)
  getEvaluationOverview(params: { days: number; source: EvaluationSource }): Promise<EvaluationOverview>;
  /** Drill-down: the tasks behind one metric, same cohort + definition as the overview. */
  listEvaluationTasks(params: {
    days: number;
    source: EvaluationSource;
    signal: EvaluationSignal;
  }): Promise<EvaluationTaskList>;
  /** Drill-down: all current-window tasks for a specific config version (hash × model). */
  listTasksByVersion(params: {
    days: number;
    source: EvaluationSource;
    configHash: string;
    modelSlug?: string;
  }): Promise<EvaluationVersionTaskList>;
  /** Fire-and-forget: enqueue judge evaluation for all unseen benchmark tasks. */
  judgeTasksBatch(): Promise<{ queued: number }>;
  /** Fetch the deep run evaluation for a task; null when none has been requested yet. */
  getTaskRunEval(taskId: string): Promise<TaskRunEvalDetail | null>;
  getTaskEvaluationEvidence(taskId: string): Promise<TaskEvaluationSnapshot>;
  /** Request a deep run evaluation — fires the judge async, returns status. */
  requestTaskRunJudge(taskId: string): Promise<{ status: "queued" | "pending" }>;

  // System skills (admin-managed library — vendored knowledge, R2 / FS backed)
  listSystemSkills(): Promise<AdminSystemSkill[]>;
  getSystemSkillDetail(name: string): Promise<SkillDetail>;
  getSystemSkillFile(name: string, filePath: string): Promise<{ path: string; content: string }>;
  uploadSystemSkill(file: File): Promise<{ name: string }>;
  deleteSystemSkill(name: string): Promise<void>;
  /** Publish / unpublish a system skill globally — does NOT touch storage. */
  toggleSystemSkillEnabled(name: string, enabled: boolean): Promise<{ name: string; enabled: boolean }>;
  /** Manual cache bust (for out-of-band R2 mutations). */
  refreshSystemSkillCache(): Promise<{ ok: true }>;
  /** DB mirror ↔ storage drift diff, grouped by resolution direction. */
  getSkillSyncStatus(): Promise<SkillSyncStatus>;
  /** One-click align: reconcile the mirror to storage; returns outcome counts. */
  alignSkillSync(): Promise<SkillSyncResult>;
  /** Upload a cover image for a system skill; returns its URL. */
  setSkillCover(name: string, file: File): Promise<{ coverImageUrl: string }>;
  /** Remove a system skill's uploaded cover (frontmatter/procedural takes over). */
  removeSkillCover(name: string): Promise<void>;
  /** Edit a system skill's category / example prompts (writes SKILL.md). */
  updateSkillMeta(name: string, patch: SkillMetaPatch): Promise<SkillDetail>;

  // Analytics
  getAnalyticsSummary(period?: AdminAnalyticsPeriod): Promise<AdminAnalyticsSummary>;
  getAnalyticsTokenTrend(period?: AdminAnalyticsPeriod): Promise<AdminAnalyticsTokenPoint[]>;
  getAnalyticsModelDistribution(period?: AdminAnalyticsPeriod): Promise<AdminAnalyticsModelDistribution[]>;
  getAnalyticsTopUsers(period?: AdminAnalyticsPeriod): Promise<AdminAnalyticsTopUser[]>;
  getAnalyticsDailyTrend(period?: AdminAnalyticsPeriod): Promise<AdminAnalyticsDailyTrend[]>;
  getAnalyticsAgentUsage(period?: AdminAnalyticsPeriod): Promise<AdminAnalyticsAgentUsage[]>;

  getStudio(agentId: string): Promise<StudioDocument>;
  saveStudio(
    agentId: string,
    input: { revision: number; draft: StudioSpec; cases: StudioCase[] },
  ): Promise<StudioDocument>;
  previewStudio(agentId: string, input: { revision: number; caseId?: string }): Promise<StudioPreviewResult>;
  reviewStudio(
    agentId: string,
    input: { revision: number; conversationId: string; verdict: "pass" | "adjust" },
  ): Promise<StudioDocument>;
  publishStudio(agentId: string, input: { revision: number; note: string }): Promise<StudioDocument>;
}
