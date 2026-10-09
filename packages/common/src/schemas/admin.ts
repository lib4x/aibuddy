import { z } from "zod";

import { reasoningEffortSchema } from "../types/ai";

// ============================================================================
// Users
// ============================================================================

export const adminUsersQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  search: z.string().optional(),
  sortBy: z.enum(["createdAt", "email", "name", "lastLoginAt"]).default("createdAt"),
  sortOrder: z.enum(["asc", "desc"]).default("desc"),
});

export const adminUpdateUserSchema = z.object({
  name: z.string().trim().min(1).optional(),
  isVerified: z.boolean().optional(),
  roles: z.array(z.string()).optional(),
  tier: z.string().optional(),
});

export const adminUserSessionsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

export const adminUserCreditsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

export const adminUserActivityQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

// ============================================================================
// Models
// ============================================================================

export const adminCreateModelSchema = z.object({
  slug: z.string().trim().min(1, "Slug is required"),
  name: z.string().trim().min(1, "Name is required"),
  provider: z.string().trim().min(1, "Provider is required"),
  description: z.string().optional(),
  gatewayModelId: z.string().optional(),
  providers: z.array(z.string()).optional(),
  contextWindow: z.number().int().optional(),
  maxOutput: z.number().int().optional(),
  inputPrice: z.number().optional(),
  outputPrice: z.number().optional(),
  cacheWritePrice: z.number().optional(),
  cacheReadPrice: z.number().optional(),
  threshold: z.number().optional(),
  minTier: z.string().optional(),
  capabilities: z.record(z.string(), z.boolean()).optional(),
  reasoningEffort: reasoningEffortSchema.optional(),
  enabled: z.boolean().optional(),
  sortOrder: z.number().int().optional(),
});

export const adminModelLookupQuerySchema = z.object({
  id: z.string().min(1, "OpenRouter model ID is required"),
});

export const adminUpdateModelSchema = z.object({
  slug: z.string().trim().min(1).optional(),
  name: z.string().trim().min(1).optional(),
  description: z.string().optional(),
  provider: z.string().optional(),
  gatewayModelId: z.string().optional(),
  providers: z.array(z.string()).optional(),
  contextWindow: z.number().int().optional(),
  maxOutput: z.number().int().optional(),
  inputPrice: z.number().optional(),
  outputPrice: z.number().optional(),
  cacheWritePrice: z.number().optional(),
  cacheReadPrice: z.number().optional(),
  threshold: z.number().optional(),
  minTier: z.string().optional(),
  capabilities: z.record(z.string(), z.boolean()).optional(),
  reasoningEffort: reasoningEffortSchema.optional(),
  enabled: z.boolean().optional(),
  sortOrder: z.number().int().optional(),
});

// ============================================================================
// Tier Configs
// ============================================================================

export const adminUpdateTierConfigSchema = z.object({
  displayName: z.string().optional(),
  description: z.string().optional(),
  defaultModelId: z.uuid().optional(),
  compactionModelId: z.uuid().optional(),
  // Capability (tools + step budget) is universal — provided by the system, NOT
  // configured per tier — so allowedTools / maxSteps are intentionally NOT accepted.
  monthlyCredits: z.number().int().optional(),
  creditRate: z.number().optional(),
  overageStrategy: z.enum(["block", "overage_limit", "allow"]).optional(),
  overageLimit: z.number().int().optional(),
  isDefault: z.boolean().optional(),
  sortOrder: z.number().int().optional(),
});

// ============================================================================
// Invitation Codes
// ============================================================================

export const adminCreateInvitationCodesSchema = z.object({
  count: z.number().int().min(1).max(1000).default(1),
  type: z.string().optional(),
  maxUses: z.number().int().min(1).optional(),
  expiresAt: z.string().optional(),
  note: z.string().optional(),
});

export const adminUpdateInvitationCodeSchema = z.object({
  isActive: z.boolean().optional(),
  note: z.string().optional(),
});

// ============================================================================
// Credits
// ============================================================================

export const adminAdjustCreditsSchema = z.object({
  userId: z.uuid("Valid userId is required"),
  amount: z.number().int("Amount must be an integer"),
  description: z.string().trim().min(1, "Description is required"),
});

export const adminUserCreditsAdjustSchema = adminAdjustCreditsSchema.omit({ userId: true });

// ============================================================================
// Subscriptions
// ============================================================================

export const adminSetSubscriptionSchema = z.object({
  userId: z.uuid("Valid userId is required"),
  tier: z.string().trim().min(1, "Tier is required"),
  source: z.string().optional(),
  expiresAt: z.string().optional(),
});

// ============================================================================
// Schedules (Admin)
// ============================================================================

export const adminSchedulesQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  search: z.string().optional(),
  enabled: z
    .enum(["true", "false"])
    .optional()
    .transform((v) => (v === undefined ? undefined : v === "true")),
  status: z.enum(["success", "failed", "skipped_quota", "skipped_disabled"]).optional(),
  kind: z.enum(["new_task", "continuation"]).optional(),
  /** Threshold (in minutes) for "stuck" filter — schedules with nextRunAt older than now − thresholdMin and enabled=true */
  stuck: z.coerce.boolean().optional(),
});

export const adminForceDisableScheduleSchema = z.object({
  reason: z.string().trim().max(500).optional(),
});

export const adminRunsByDayQuerySchema = z.object({
  /** Days of history to return; clamped to [1, 90]. Bucketed by UTC day. */
  days: z.coerce.number().int().min(1).max(90).default(7),
});

export const adminEvaluationQuerySchema = z.object({
  /** Window length in UTC days (today included). */
  days: z.coerce.number().int().min(7).max(90).default(30),
  source: z.enum(["all", "manual", "scheduled"]).default("all"),
});

export const adminEvaluationTasksQuerySchema = adminEvaluationQuerySchema.extend({
  signal: z.enum([
    "unsuccessful",
    "intervened",
    "clarify",
    "approval",
    "userAbort",
    "negativeFeedback",
    "abnormalFinish",
    "costly",
    "slow",
  ]),
});

export const adminEvaluationVersionTasksQuerySchema = adminEvaluationQuerySchema.extend({
  /** First 12 hex chars of MD5(instructions) — identifies a config version. */
  configHash: z.string().min(1).max(32),
  modelSlug: z.string().optional(),
});

export const adminTaskContextQuerySchema = z.object({
  /** Chronological step ordinal (1-based) of the compaction round to select (highlights what that
   *  round changed). Omit for the latest/full state. Out-of-range values fall back to latest. */
  step: z.coerce.number().int().positive().optional(),
});

// ============================================================================
// Tasks (Admin)
// ============================================================================

export const adminTasksQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  search: z.string().optional(),
  /** Derived admin status: running / awaiting_input come from isActive + awaitingUserInputAt;
   *  completed / failed / aborted / interrupted come from the lastFinishReason column. */
  status: z.enum(["running", "awaiting_input", "completed", "failed", "aborted", "interrupted"]).optional(),
  /** Only tasks born from a schedule fire (scheduleId is not null). */
  scheduled: z.coerce.boolean().optional(),
  /** Only tasks marked as admin-curated benchmarks. */
  benchmark: z.coerce.boolean().optional(),
});

export const adminForceAbortTaskSchema = z.object({
  reason: z.string().trim().max(500).optional(),
});

export const adminSetTaskBenchmarkSchema = z.object({
  benchmark: z.boolean(),
});

// ============================================================================
// MCP Servers (Admin)
// ============================================================================

export const adminCreateMcpServerSchema = z.object({
  name: z.string().trim().min(1),
  displayName: z.string().optional(),
  description: z.string().optional(),
  icon: z.string().optional(),
  author: z.string().optional(),
  transport: z.record(z.string(), z.unknown()),
  minTier: z.string().optional(),
  authType: z.string().optional(),
  authSchema: z.unknown().optional(),
  enabled: z.boolean().optional(),
  sortOrder: z.number().int().optional(),
});

export const adminUpdateMcpServerSchema = z.object({
  name: z.string().trim().min(1).optional(),
  displayName: z.string().optional(),
  description: z.string().optional(),
  icon: z.string().optional(),
  author: z.string().optional(),
  transport: z.record(z.string(), z.unknown()).optional(),
  minTier: z.string().optional(),
  authType: z.string().optional(),
  authSchema: z.unknown().optional(),
  enabled: z.boolean().optional(),
  sortOrder: z.number().int().optional(),
});
