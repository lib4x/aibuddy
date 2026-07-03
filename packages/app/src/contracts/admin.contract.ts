import type { AdminSystemSkill, SkillDetail, TaskBudgetSnapshot } from "@zapvol/common";

export interface AdminUserItem {
  id: string;
  email: string;
  username: string | null;
  name: string | null;
  avatar: string | null;
  isVerified: boolean;
  roles: string[];
  tier: string;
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
  agent: { id: string; name: string } | null;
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

export type AdminTaskStatus = "running" | "awaiting_input" | "completed" | "failed" | "aborted";

export interface AdminTaskListItem {
  id: string;
  title: string | null;
  status: AdminTaskStatus;
  isActive: boolean;
  messageCount: number;
  totalTokens: number;
  modelSlug: string | null;
  approvalMode: "ask" | "auto" | "full" | null;
  scheduleId: string | null;
  createdAt: number;
  updatedAt: number;
  awaitingUserInputAt: number | null;
  user: { id: string; email: string; name: string | null } | null;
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
  predictedInputTokens: number | null;
  compactionSavedTokens: number;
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
  approvalMode: "ask" | "auto" | "full" | null;
  scheduleId: string | null;
  lastFinishReason: "completed" | "failed" | "aborted" | null;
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
  recentLedger: AdminCreditLedgerEntry[];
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
  title: string | null;
  isActive: boolean;
  messageCount: number;
  createdAt: string;
  lastMessageAt: string | null;
}

export interface AdminActivitySummary {
  counts: AdminActivityCounts;
  recentTasks: AdminRecentTask[];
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

export interface AdminClient {
  // Users
  listUsers(params?: {
    page?: number;
    pageSize?: number;
    search?: string;
    sortBy?: string;
    sortOrder?: string;
  }): Promise<PaginatedResult<AdminUserItem>>;
  updateUser(id: string, data: { name?: string; isVerified?: boolean; roles?: string[]; tier?: string }): Promise<void>;
  getUser(id: string): Promise<AdminUserItem>;

  // User detail — sessions / credits / activity
  listUserSessions(id: string): Promise<AdminSessionItem[]>;
  revokeUserSession(id: string, sessionId: string): Promise<void>;
  revokeAllUserSessions(id: string): Promise<{ revoked: number }>;
  getUserCredits(id: string): Promise<AdminUserCredits>;
  adjustUserCredits(id: string, data: { amount: number; description: string }): Promise<{ credits: number }>;
  getUserActivitySummary(id: string): Promise<AdminActivitySummary>;

  // Models
  listModels(): Promise<unknown[]>;
  createModel(data: Record<string, unknown>): Promise<{ id: string; slug: string; name: string }>;
  updateModel(id: string, data: Record<string, unknown>): Promise<{ id: string; slug: string; name: string }>;
  deleteModel(id: string): Promise<void>;
  lookupModel(openRouterId: string): Promise<Record<string, unknown>>;

  // Tier Configs
  listTierConfigs(): Promise<unknown[]>;
  updateTierConfig(tier: string, data: Record<string, unknown>): Promise<void>;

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

  // MCP Servers (system)
  listSystemMcpServers(): Promise<unknown[]>;
  createSystemMcpServer(data: Record<string, unknown>): Promise<{ id: string; name: string }>;
  updateSystemMcpServer(id: string, data: Record<string, unknown>): Promise<void>;

  // Schedules (oversight only — full CRUD belongs to per-user routes)
  listSchedules(params?: AdminSchedulesQuery): Promise<PaginatedResult<AdminScheduleListItem>>;
  getScheduleStats(): Promise<AdminScheduleStats>;
  getScheduleRunsByDay(days: number): Promise<AdminScheduleRunsByDay[]>;
  forceDisableSchedule(id: string, reason?: string): Promise<void>;

  // Tasks (oversight only — metadata + token metrics, never message content)
  listTasks(params?: AdminTasksQuery): Promise<PaginatedResult<AdminTaskListItem>>;
  getTaskStats(): Promise<AdminTaskStats>;
  getTaskRunsByDay(days: number): Promise<AdminTaskRunsByDay[]>;
  getTaskDetail(id: string): Promise<AdminTaskDetail>;
  /** Lazy — fetched when the Steps tab opens. */
  getTaskSteps(id: string): Promise<AdminTaskStep[]>;
  /** Lazy — fetched when the Subagents tab opens. */
  getTaskSubagents(id: string): Promise<AdminSubagentRun[]>;
  forceAbortTask(id: string, reason?: string): Promise<void>;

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
}
