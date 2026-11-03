import { hashPassword } from "better-auth/crypto";

import type {
  AdminCreateMcpServerInput,
  AdminCreateUserInput,
  AdminMcpTestResult,
  AdminSystemMcpServer,
  AdminSystemSkill,
  AdminTestMcpServerInput,
  AdminUpdateMcpServerInput,
  AdminUsersQuery,
  EvaluationOverview,
  EvaluationSignal,
  EvaluationSource,
  EvaluationTaskList,
  EvaluationVersionTaskList,
  SkillDetail,
  SkillFile,
  SkillMetaPatch,
  SkillSyncResult,
  SkillSyncStatus,
  TaskEvaluationSnapshot,
  TaskLoadout,
  TaskRunEvalDetail,
} from "@aibuddy/common";
import type { aiStreamStructured } from "@aibuddy/ai";
import type { OpenRouterLookupResult } from "@aibuddy/core";

import { createR2Client } from "@/lib/r2";
import type { Database } from "@/db";
import { createR2FileStorage } from "@/infra/r2-file-storage";
import type {
  toAdminInvitationCode,
  toAdminInvitationCodeSummary,
  toAdminModel,
  toAdminModelSummary,
  toAdminTierConfig,
  toAdminUser,
} from "@/mappers/admin-mapper";
import { createAdminMcpRepository } from "@/repositories/admin-mcp-repository";
import { createAdminUserCreationRepository } from "@/repositories/admin-user-creation-repository";
import { createSkillRepository } from "@/repositories/skill-repository";

import { createAdminActivityService } from "./admin-activity-service";
import type { AdminActivitySummary } from "./admin-activity-service";
import { createAdminAnalyticsService } from "./admin-analytics-service";
import type {
  AnalyticsAgentUsage,
  AnalyticsDailyTrend,
  AnalyticsModelDistribution,
  AnalyticsPeriod,
  AnalyticsSummary,
  AnalyticsTokenPoint,
  AnalyticsTopUser,
} from "./admin-analytics-service";
import { createAdminCreditService } from "./admin-credit-service";
import type { AdminUserCredits } from "./admin-credit-service";
import { createAdminEvaluationService } from "./admin-evaluation-service";
import { createAdminInvitationCodeService } from "./admin-invitation-code-service";
import { createAdminMcpServerService } from "./admin-mcp-server-service";
import { createAdminModelService } from "./admin-model-service";
import { createAdminScheduleService } from "./admin-schedule-service";
import type { AdminScheduleListItem, AdminScheduleRunsByDay, AdminScheduleStats } from "./admin-schedule-service";
import { createAdminSessionService } from "./admin-session-service";
import type { AdminSessionsPage } from "./admin-session-service";
import { createAdminSkillService } from "./admin-skill-service";
import { createAdminSubscriptionService } from "./admin-subscription-service";
import { createAdminTaskService } from "./admin-task-service";
import type {
  AdminSubagentRun,
  AdminTaskContext,
  AdminTaskDetail,
  AdminTaskListItem,
  AdminTaskRunsByDay,
  AdminTaskStats,
  AdminTaskStatus,
  AdminTaskStep,
} from "./admin-task-service";
import { createAdminTierConfigService } from "./admin-tier-config-service";
import { createAdminUserCreationService } from "./admin-user-creation-service";
import { createAdminUserService } from "./admin-user-service";

// The user / model / tier-config / invitation-code payloads are defined by their
// mapper's return shape (the single source for that row → API projection), so the
// interface points at those return types rather than restating the field lists.
type AdminUser = ReturnType<typeof toAdminUser>;
type AdminModel = ReturnType<typeof toAdminModel>;
type AdminModelSummary = ReturnType<typeof toAdminModelSummary>;
type AdminTierConfig = ReturnType<typeof toAdminTierConfig>;
type AdminInvitationCode = ReturnType<typeof toAdminInvitationCode>;
type AdminInvitationCodeSummary = ReturnType<typeof toAdminInvitationCodeSummary>;

/** System MCP server row (system-scoped `mcp_server`). */

/** Awaited streamed LLM-as-judge result for one part's compaction. */
type CompactionEvalStream = Awaited<ReturnType<typeof aiStreamStructured>>;

/** A page of admin list results — `{ items, total, page, pageSize }`. */
interface AdminPage<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

/**
 * Platform-admin surface — the composition of every `admin-*` sub-service into one
 * facade (users, models, tier configs, invitation codes, credits, subscriptions,
 * system MCP servers, schedules, tasks, sessions, activity, system skills). One
 * instance per server; each method is a thin authorization/oversight operation over
 * the platform-wide tables. Oversight reads carry metadata + metrics only — never
 * message / prompt content.
 */
export interface AdminService {
  // ── Users (admin-user-service) ──
  /** Paginated cross-user directory with role / tier / task-count joins. */
  createUser(input: AdminCreateUserInput, actorId: string): Promise<{ id: string }>;
  listUsers(query: AdminUsersQuery): Promise<AdminPage<AdminUser>>;
  /** Full admin view of one user; throws 404 when missing. */
  getUser(id: string): Promise<AdminUser>;
  /** Update basic fields, sync roles, and upsert the subscription tier. */
  updateUser(
    id: string,
    data: { name?: string; isVerified?: boolean; roles?: string[]; tier?: string },
    actorId: string,
  ): Promise<null>;

  // ── Models (admin-model-service) ──
  /** All models, ascending by sort order. */
  listModels(): Promise<AdminModel[]>;
  /** Insert a model row; returns the id/slug/name summary. */
  createModel(data: Record<string, unknown>): Promise<AdminModelSummary>;
  /** Patch a model row; throws 404 when missing. */
  updateModel(id: string, data: Record<string, unknown>): Promise<AdminModelSummary>;
  /** Delete a model; throws 409 when a tier config still references it. */
  deleteModel(id: string): Promise<null>;
  /** Look up OpenRouter catalog metadata for a gateway model id. */
  lookupModel(openRouterId: string): Promise<OpenRouterLookupResult>;

  // ── Tier configs (admin-tier-config-service) ──
  /** All tier configs, ascending by sort order. */
  listTierConfigs(): Promise<AdminTierConfig[]>;
  /** Patch one tier's config; throws 404 when missing. */
  updateTierConfig(tier: string, data: Record<string, unknown>): Promise<null>;

  // ── Invitation codes (admin-invitation-code-service) ──
  /** All invitation codes, newest first, with usage counts. */
  listInvitationCodes(): Promise<AdminInvitationCode[]>;
  /** Mint 1–1000 codes under the admin's provenance. */
  createInvitationCodes(
    adminUserId: string,
    data: { count: number; type?: string; maxUses?: number; expiresAt?: string; note?: string },
  ): Promise<AdminInvitationCodeSummary[]>;
  /** Toggle active flag / edit note; throws 404 when missing. */
  updateInvitationCode(id: string, data: { isActive?: boolean; note?: string }): Promise<null>;

  // ── Credits (admin-credit-service) ──
  /** Apply a manual credit adjustment and record a ledger entry. */
  adjustCredits(data: { userId: string; amount: number; description: string }): Promise<{ credits: number }>;
  /** Current balance + paginated ledger for one user. */
  getUserCredits(userId: string, params: { page: number; pageSize: number }): Promise<AdminUserCredits>;

  // ── Subscriptions (admin-subscription-service) ──
  /** Upsert a user's subscription tier / source / expiry. */
  setSubscription(data: { userId: string; tier: string; source?: string; expiresAt?: string }): Promise<null>;

  // ── System MCP servers (admin-mcp-server-service) ──
  /** All system-scoped MCP servers, ascending by sort order. */
  testSystemMcpServer(data: AdminTestMcpServerInput): Promise<AdminMcpTestResult>;
  listSystemMcpServers(): Promise<AdminSystemMcpServer[]>;
  /** Insert a system-scoped MCP server; returns id/name. */
  createSystemMcpServer(data: AdminCreateMcpServerInput): Promise<{ id: string; name: string }>;
  /** Patch a system-scoped MCP server; throws 404 when missing. */
  updateSystemMcpServer(id: string, data: AdminUpdateMcpServerInput): Promise<null>;

  // ── Schedules (admin-schedule-service) ──
  /** Paginated cross-user schedule oversight (prompts excluded). */
  listSchedules(query: {
    page: number;
    pageSize: number;
    search?: string;
    enabled?: boolean;
    status?: AdminScheduleListItem["lastStatus"];
    kind?: AdminScheduleListItem["kind"];
    stuck?: boolean;
  }): Promise<AdminPage<AdminScheduleListItem>>;
  /** Enabled / disabled / failing / stuck / continuation totals. */
  getScheduleStats(): Promise<AdminScheduleStats>;
  /** Per-day per-status fire counts, zero-filled, UTC-bucketed. */
  getRunsByDay(daysBack: number): Promise<AdminScheduleRunsByDay[]>;
  /** Emergency switch for a runaway schedule; idempotent when already off. */
  forceDisableSchedule(id: string, reason?: string): Promise<void>;

  // ── Tasks (admin-task-service) ──
  /** Paginated cross-user task oversight with per-task token totals (prompts excluded). */
  listTasks(query: {
    page: number;
    pageSize: number;
    search?: string;
    status?: AdminTaskStatus;
    scheduled?: boolean;
    benchmark?: boolean;
  }): Promise<AdminPage<AdminTaskListItem>>;
  /** Running / awaiting-input / failed(24h) / scheduled / token(24h) totals. */
  getTaskStats(): Promise<AdminTaskStats>;
  /** Per-day created counts bucketed by terminal status, zero-filled, UTC. */
  getTasksByDay(daysBack: number): Promise<AdminTaskRunsByDay[]>;
  /** Base detail payload (usage tiles + tab-badge counts); throws 404 when missing. */
  getTaskDetail(id: string): Promise<AdminTaskDetail>;
  /** Lazy — per-step process telemetry for the Steps tab. */
  getTaskSteps(id: string): Promise<AdminTaskStep[]>;
  /** Lazy — subagent runs for the Subagents tab. */
  getTaskSubagents(id: string): Promise<AdminSubagentRun[]>;
  /** Lazy — assembled system prompt + model-facing tool names for the Loadout tab. */
  getTaskLoadout(id: string): Promise<TaskLoadout>;
  /** Lazy — the Context tab's raw-vs-compacted assembly for a selected pass. */
  getTaskContext(id: string, step?: number): Promise<AdminTaskContext>;
  /** Stream an LLM-as-judge verdict on one part's compaction; throws 404 before any stream when absent. */
  streamCompactionEval(id: string, partKey: string): Promise<CompactionEvalStream>;
  /** Force a task to terminal aborted state; returns the owner id for the route to notify. */
  forceAbortTask(id: string, reason?: string): Promise<{ ownerId: string | null }>;
  /** Set or clear the benchmark flag on a task (admin-curated gold-standard marker). */
  setTaskBenchmark(id: string, value: boolean): Promise<void>;

  // ── Evaluations (admin-evaluation-service) ──
  /** Rule-based agent quality overview for tasks created in the last `days` UTC days (+ prior window). */
  getEvaluationOverview(query: { days: number; source: EvaluationSource }): Promise<EvaluationOverview>;
  /** Drill-down: the current-window cohort tasks matching one metric's definition (capped, sorted per signal). */
  listEvaluationTasks(query: {
    days: number;
    source: EvaluationSource;
    signal: EvaluationSignal;
  }): Promise<EvaluationTaskList>;
  /** Drill-down: all current-window cohort tasks with a specific config version (hash × model). */
  listTasksByVersion(query: {
    days: number;
    source: EvaluationSource;
    configHash: string;
    modelSlug?: string;
  }): Promise<EvaluationVersionTaskList>;
  /** Fire-and-forget: enqueue judge evaluation for all unseen benchmark tasks. Returns queued count. */
  judgeTasksBatch(): Promise<{ queued: number }>;
  /** Fetch the deep run evaluation for a task; null when none has been requested yet. */
  getTaskRunEval(taskId: string): Promise<TaskRunEvalDetail | null>;
  getTaskEvaluationEvidence(taskId: string): Promise<TaskEvaluationSnapshot>;
  /** Request a deep run evaluation for a task; fires the judge async and returns status. */
  requestTaskRunJudge(taskId: string): Promise<{ status: "queued" | "pending" }>;

  // ── Analytics (admin-analytics-service) ──
  /** Summary cards with period-over-period delta %. */
  getAnalyticsSummary(period: AnalyticsPeriod): Promise<AnalyticsSummary>;
  /** Token usage trend — hourly buckets for "today", daily for "7d"/"30d". */
  getAnalyticsTokenTrend(period: AnalyticsPeriod): Promise<AnalyticsTokenPoint[]>;
  /** Top models by total tokens consumed. */
  getAnalyticsModelDistribution(period: AnalyticsPeriod): Promise<AnalyticsModelDistribution[]>;
  /** Top users by total tokens consumed. */
  getAnalyticsTopUsers(period: AnalyticsPeriod): Promise<AnalyticsTopUser[]>;
  /** Daily task + distinct-user counts. */
  getAnalyticsDailyTrend(period: AnalyticsPeriod): Promise<AnalyticsDailyTrend[]>;
  /** Agent-type distribution by execution count. */
  getAnalyticsAgentUsage(period: AnalyticsPeriod): Promise<AnalyticsAgentUsage[]>;

  // ── Sessions (admin-session-service) ──
  /** Paginated auth sessions for one user (most-recently-seen first). */
  listUserSessions(userId: string, params: { page: number; pageSize: number }): Promise<AdminSessionsPage>;
  /** Revoke one session; throws 404 when missing. */
  revokeUserSession(userId: string, sessionId: string): Promise<void>;
  /** Revoke all of a user's sessions; returns the revoked count. */
  revokeAllUserSessions(userId: string): Promise<{ revoked: number }>;

  // ── Activity (admin-activity-service) ──
  /** Per-user activity counts + recent tasks page; throws 404 when the user is missing. */
  getUserActivitySummary(userId: string, params: { page: number; pageSize: number }): Promise<AdminActivitySummary>;

  // ── System skills (admin-skill-service) ──
  /** All system skills (single DB read of the mirror table). */
  listSystemSkills(): Promise<AdminSystemSkill[]>;
  /** One system skill's detail: R2 body/tree + DB enabled flag; throws 404 when missing. */
  getSystemSkillDetail(name: string): Promise<SkillDetail>;
  /** Read one file's content from a system skill; throws 404 when missing. */
  readSystemSkillFile(name: string, path: string): Promise<string>;
  /** Write a system skill to R2 then upsert its DB mirror row with provenance. */
  uploadSystemSkill(name: string, files: SkillFile[], uploadedBy: string): Promise<{ name: string }>;
  /** Delete a system skill from R2 and its DB mirror row. */
  deleteSystemSkill(name: string): Promise<void>;
  /** Publish / unpublish a system skill (DB flag only; storage untouched). */
  toggleSystemSkillEnabled(name: string, enabled: boolean): Promise<void>;
  /** Reconcile R2 → DB mirror and invalidate the read-side cache. */
  refreshSystemSkillCache(): Promise<void>;
  /** Read-only DB mirror ↔ storage drift diff, grouped by resolution. */
  getSkillSyncStatus(): Promise<SkillSyncStatus>;
  /** One-click align: reconcile the mirror to storage; returns outcome counts. */
  alignSkillSync(): Promise<SkillSyncResult>;
  /** Store an uploaded cover image for a system skill; returns its public URL. */
  setSystemSkillCover(
    name: string,
    image: { buffer: Buffer; filename: string; mediaType: string },
  ): Promise<{ coverImageUrl: string }>;
  /** Clear a system skill's uploaded cover (frontmatter/procedural takes over). */
  removeSystemSkillCover(name: string): Promise<void>;
  /** Edit presentational frontmatter (category / example prompts) → returns fresh detail. */
  updateSystemSkillMeta(name: string, patch: SkillMetaPatch): Promise<SkillDetail>;
}

export function createAdminService(db: Database): AdminService {
  return {
    ...createAdminUserService(db),
    ...createAdminUserCreationService({ repository: createAdminUserCreationRepository(db), hashPassword }),
    ...createAdminModelService(db),
    ...createAdminTierConfigService(db),
    ...createAdminInvitationCodeService(db),
    ...createAdminCreditService(db),
    ...createAdminSubscriptionService(db),
    ...createAdminMcpServerService(createAdminMcpRepository(db)),
    ...createAdminScheduleService(db),
    ...createAdminTaskService(db),
    ...createAdminAnalyticsService(db),
    ...createAdminEvaluationService(db),
    ...createAdminSessionService(db),
    ...createAdminActivityService(db),
    // System skills — talks to skillRegistry (file IO) + SkillRepository
    // (system_skill_setting table for publish/unpublish state) + FileStorage
    // (cover images, same R2/local adapter as uploads).
    ...createAdminSkillService(createSkillRepository(db), createR2FileStorage(createR2Client())),
  };
}
