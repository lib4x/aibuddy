import { Hono } from "hono";
import { z } from "zod";

import {
  addOrgMemberSchema,
  ADMIN_API_BINDINGS,
  adminAdjustCreditsSchema,
  adminAnalyticsPeriodSchema,
  adminCompactionEvalRequestSchema,
  adminCreateInvitationCodesSchema,
  adminCreateMcpServerSchema,
  adminCreateModelSchema,
  adminCreateUserSchema,
  adminEvaluationQuerySchema,
  adminEvaluationTasksQuerySchema,
  adminEvaluationVersionTasksQuerySchema,
  adminForceAbortTaskSchema,
  adminForceDisableScheduleSchema,
  adminModelLookupQuerySchema,
  adminRunsByDayQuerySchema,
  adminSchedulesQuerySchema,
  adminSetSubscriptionSchema,
  adminSetTaskBenchmarkSchema,
  adminTaskContextQuerySchema,
  adminTasksQuerySchema,
  adminTestMcpServerSchema,
  adminUpdateInvitationCodeSchema,
  adminUpdateMcpServerSchema,
  adminUpdateModelSchema,
  adminUpdateTierConfigSchema,
  adminUpdateUserSchema,
  adminUserActivityQuerySchema,
  adminUserCreditsAdjustSchema,
  adminUserCreditsQuerySchema,
  adminUserSessionsQuerySchema,
  adminUsersQuerySchema,
  err,
  hrDisableSchema,
  hrJoinSchema,
  hrMoveSchema,
  newOrgSchema,
  newPermissionGroupSchema,
  newPermissionSchema,
  newRoleSchema,
  newRuleSchema,
  ok,
  orgUpdateSchema,
  permissionGroupUpdateSchema,
  permissionUpdateSchema,
  rbacApproveSchema,
  rbacAuditQuerySchema,
  rbacChangeRequestQuerySchema,
  rbacCheckQuerySchema,
  rbacDraftSaveSchema,
  rbacDraftScopeSchema,
  rbacGrantReviewSchema,
  rbacMembershipSchema,
  rbacOrgTreeQuerySchema,
  rbacRejectSchema,
  rbacRulePreviewSchema,
  rbacSubmitDraftSchema,
  roleUpdateSchema,
  ruleUpdateSchema,
  skillMetaPatchSchema,
  studioPreviewSchema,
  studioPublishSchema,
  studioReviewSchema,
  studioSaveSchema,
  updateAppSettingsSchema,
  type RbacChangeSet,
} from "@aibuddy/common";
import { createChatService } from "@aibuddy/core";
import { UnzipError, unzipToSkillFiles } from "@aibuddy/skill";

import { abortManager } from "@/lib/abort-manager";
import { h } from "@/lib/h";
import type { AppEnv } from "@/lib/types";
import { getUserRoles } from "@/lib/user-roles";
import { wsHub } from "@/lib/ws-hub";
import { db } from "@/db";
import { requireAuth } from "@/middleware/auth";
import { requirePermission } from "@/middleware/require-permission";
import { createAdminTaskUsageRepository } from "@/repositories/admin-task-usage-repository";
import { createStudioRepository } from "@/repositories/studio-repository";
import { serverRepos, serverServices } from "@/service-registry";
import { createAdminStudioService } from "@/services/admin/admin-studio-service";
import { createAdminTaskUsageService } from "@/services/admin/admin-task-usage-service";
import { judgeTaskById } from "@/services/task-eval-judge-service";

// Multipart upload cap for system skill zips. Matches the user-upload cap on
// /api/skills/upload — admin doesn't get a larger budget by virtue of role.
const MAX_SKILL_ZIP_BYTES = 1024 * 1024;

// Cover image upload limits (system skill covers).
const MAX_COVER_BYTES = 2 * 1024 * 1024;
const COVER_MIME = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);

const app = new Hono<AppEnv>();
const adminService = serverServices.admin;
const agentService = serverServices.agent;
const rbacService = serverServices.rbac;
const settingService = serverServices.setting;

app.get(
  ADMIN_API_BINDINGS["GET /rbac/assignable-roles"].path,
  h({ auth: { permissions: ADMIN_API_BINDINGS["GET /rbac/assignable-roles"].permissions } }, async ({ user }) =>
    rbacService.listAssignableRoles((await getUserRoles(user.id)).includes("admin")),
  ),
);

// =========================================================================
// Users
// =========================================================================

// GET /api/admin/users
app.get(
  ADMIN_API_BINDINGS["GET /users"].path,
  h(
    { auth: { permissions: ADMIN_API_BINDINGS["GET /users"].permissions }, query: adminUsersQuerySchema },
    async ({ validQuery }) => {
      return adminService.listUsers(validQuery);
    },
  ),
);

app.post(
  ADMIN_API_BINDINGS["POST /users"].path,
  h({ auth: ADMIN_API_BINDINGS["POST /users"].roles, body: adminCreateUserSchema, status: 201 }, ({ body, user }) =>
    adminService.createUser(body, user.id),
  ),
);

// GET /api/admin/users/:id
app.get(
  ADMIN_API_BINDINGS["GET /users/:id"].path,
  h({ auth: { permissions: ADMIN_API_BINDINGS["GET /users/:id"].permissions } }, async ({ params }) => {
    return adminService.getUser(params.id);
  }),
);

// PATCH /api/admin/users/:id
app.patch(
  ADMIN_API_BINDINGS["PATCH /users/:id"].path,
  h(
    { auth: { permissions: ADMIN_API_BINDINGS["PATCH /users/:id"].permissions }, body: adminUpdateUserSchema },
    async ({ params, body, user }) => {
      return adminService.updateUser(params.id, body, user.id);
    },
  ),
);

// GET /api/admin/users/:id/sessions
app.get(
  ADMIN_API_BINDINGS["GET /users/:id/sessions"].path,
  h(
    {
      auth: { permissions: ADMIN_API_BINDINGS["GET /users/:id/sessions"].permissions },
      query: adminUserSessionsQuerySchema,
    },
    async ({ params, validQuery }) => {
      return adminService.listUserSessions(params.id, validQuery);
    },
  ),
);

// DELETE /api/admin/users/:id/sessions — revoke all sessions for this user
app.delete(
  ADMIN_API_BINDINGS["DELETE /users/:id/sessions"].path,
  h({ auth: { permissions: ADMIN_API_BINDINGS["DELETE /users/:id/sessions"].permissions } }, async ({ params }) => {
    return adminService.revokeAllUserSessions(params.id);
  }),
);

// DELETE /api/admin/users/:id/sessions/:sessionId — revoke a single session
app.delete(
  ADMIN_API_BINDINGS["DELETE /users/:id/sessions/:sessionId"].path,
  h(
    { auth: { permissions: ADMIN_API_BINDINGS["DELETE /users/:id/sessions/:sessionId"].permissions } },
    async ({ params }) => {
      await adminService.revokeUserSession(params.id, params.sessionId);
      return { ok: true };
    },
  ),
);

// GET /api/admin/users/:id/credits — balance + paginated ledger
app.get(
  ADMIN_API_BINDINGS["GET /users/:id/credits"].path,
  h(
    {
      auth: { permissions: ADMIN_API_BINDINGS["GET /users/:id/credits"].permissions },
      query: adminUserCreditsQuerySchema,
    },
    async ({ params, validQuery }) => {
      return adminService.getUserCredits(params.id, validQuery);
    },
  ),
);

// POST /api/admin/users/:id/credits — adjust credits for this user
app.post(
  ADMIN_API_BINDINGS["POST /users/:id/credits"].path,
  h(
    {
      auth: { permissions: ADMIN_API_BINDINGS["POST /users/:id/credits"].permissions },
      body: adminUserCreditsAdjustSchema,
    },
    async ({ params, body }) => {
      return adminService.adjustCredits({ userId: params.id, amount: body.amount, description: body.description });
    },
  ),
);

// GET /api/admin/users/:id/activity-summary — counts + paginated tasks
app.get(
  ADMIN_API_BINDINGS["GET /users/:id/activity-summary"].path,
  h(
    {
      auth: { permissions: ADMIN_API_BINDINGS["GET /users/:id/activity-summary"].permissions },
      query: adminUserActivityQuerySchema,
    },
    async ({ params, validQuery }) => {
      return adminService.getUserActivitySummary(params.id, validQuery);
    },
  ),
);

// =========================================================================
// Agents — admin sees both active + inactive (regular /api/agents filters)
// =========================================================================

// GET /api/admin/agents
app.get(
  ADMIN_API_BINDINGS["GET /agents"].path,
  h({ auth: { permissions: ADMIN_API_BINDINGS["GET /agents"].permissions } }, async () => {
    return agentService.listAll();
  }),
);

// =========================================================================
// Models
// =========================================================================

// GET /api/admin/models
app.get(
  ADMIN_API_BINDINGS["GET /models"].path,
  h({ auth: { permissions: ADMIN_API_BINDINGS["GET /models"].permissions } }, async () => {
    return adminService.listModels();
  }),
);

// GET /api/admin/models/lookup?id=openai/gpt-5
app.get(
  ADMIN_API_BINDINGS["GET /models/lookup"].path,
  h(
    { auth: { permissions: ADMIN_API_BINDINGS["GET /models/lookup"].permissions }, query: adminModelLookupQuerySchema },
    async ({ validQuery }) => {
      return adminService.lookupModel(validQuery.id);
    },
  ),
);

// POST /api/admin/models
app.post(
  ADMIN_API_BINDINGS["POST /models"].path,
  h(
    {
      auth: { permissions: ADMIN_API_BINDINGS["POST /models"].permissions },
      body: adminCreateModelSchema,
      status: 201,
    },
    async ({ body }) => {
      return adminService.createModel(body);
    },
  ),
);

// PATCH /api/admin/models/:id
app.patch(
  ADMIN_API_BINDINGS["PATCH /models/:id"].path,
  h(
    { auth: { permissions: ADMIN_API_BINDINGS["PATCH /models/:id"].permissions }, body: adminUpdateModelSchema },
    async ({ params, body }) => {
      return adminService.updateModel(params.id, body);
    },
  ),
);

// DELETE /api/admin/models/:id
app.delete(
  ADMIN_API_BINDINGS["DELETE /models/:id"].path,
  h({ auth: { permissions: ADMIN_API_BINDINGS["DELETE /models/:id"].permissions } }, async ({ params }) => {
    return adminService.deleteModel(params.id);
  }),
);

// =========================================================================
// Tier Configs
// =========================================================================

// GET /api/admin/tier-configs
app.get(
  ADMIN_API_BINDINGS["GET /tier-configs"].path,
  h({ auth: { permissions: ADMIN_API_BINDINGS["GET /tier-configs"].permissions } }, async () => {
    return adminService.listTierConfigs();
  }),
);

// PATCH /api/admin/tier-configs/:tier
app.patch(
  ADMIN_API_BINDINGS["PATCH /tier-configs/:tier"].path,
  h(
    {
      auth: { permissions: ADMIN_API_BINDINGS["PATCH /tier-configs/:tier"].permissions },
      body: adminUpdateTierConfigSchema,
    },
    async ({ params, body }) => {
      return adminService.updateTierConfig(params.tier, body);
    },
  ),
);

// =========================================================================
// Invitation Codes
// =========================================================================

// GET /api/admin/invitation-codes
app.get(
  ADMIN_API_BINDINGS["GET /invitation-codes"].path,
  h({ auth: { permissions: ADMIN_API_BINDINGS["GET /invitation-codes"].permissions } }, async () => {
    return adminService.listInvitationCodes();
  }),
);

// POST /api/admin/invitation-codes
app.post(
  ADMIN_API_BINDINGS["POST /invitation-codes"].path,
  h(
    {
      auth: { permissions: ADMIN_API_BINDINGS["POST /invitation-codes"].permissions },
      body: adminCreateInvitationCodesSchema,
      status: 201,
    },
    async ({ user, body }) => {
      return adminService.createInvitationCodes(user.id, body);
    },
  ),
);

// PATCH /api/admin/invitation-codes/:id
app.patch(
  ADMIN_API_BINDINGS["PATCH /invitation-codes/:id"].path,
  h(
    {
      auth: { permissions: ADMIN_API_BINDINGS["PATCH /invitation-codes/:id"].permissions },
      body: adminUpdateInvitationCodeSchema,
    },
    async ({ params, body }) => {
      return adminService.updateInvitationCode(params.id, body);
    },
  ),
);

// =========================================================================
// Credits
// =========================================================================

// POST /api/admin/credits
app.post(
  ADMIN_API_BINDINGS["POST /credits"].path,
  h(
    { auth: { permissions: ADMIN_API_BINDINGS["POST /credits"].permissions }, body: adminAdjustCreditsSchema },
    async ({ body }) => {
      return adminService.adjustCredits(body);
    },
  ),
);

// =========================================================================
// Subscriptions
// =========================================================================

// PATCH /api/admin/subscriptions
app.patch(
  ADMIN_API_BINDINGS["PATCH /subscriptions"].path,
  h(
    { auth: { permissions: ADMIN_API_BINDINGS["PATCH /subscriptions"].permissions }, body: adminSetSubscriptionSchema },
    async ({ body }) => {
      return adminService.setSubscription(body);
    },
  ),
);

// =========================================================================
// MCP Servers (system scope)
// =========================================================================

// GET /api/admin/mcp-servers
app.get(
  ADMIN_API_BINDINGS["GET /mcp-servers"].path,
  h({ auth: { permissions: ADMIN_API_BINDINGS["GET /mcp-servers"].permissions } }, async () => {
    return adminService.listSystemMcpServers();
  }),
);

app.post(
  ADMIN_API_BINDINGS["POST /mcp-servers/test"].path,
  h(
    { auth: { permissions: ADMIN_API_BINDINGS["POST /mcp-servers/test"].permissions }, body: adminTestMcpServerSchema },
    async ({ body }) => adminService.testSystemMcpServer(body),
  ),
);

// POST /api/admin/mcp-servers
app.post(
  ADMIN_API_BINDINGS["POST /mcp-servers"].path,
  h(
    {
      auth: { permissions: ADMIN_API_BINDINGS["POST /mcp-servers"].permissions },
      body: adminCreateMcpServerSchema,
      status: 201,
    },
    async ({ body }) => {
      return adminService.createSystemMcpServer(body);
    },
  ),
);

// PATCH /api/admin/mcp-servers/:id
app.patch(
  ADMIN_API_BINDINGS["PATCH /mcp-servers/:id"].path,
  h(
    {
      auth: { permissions: ADMIN_API_BINDINGS["PATCH /mcp-servers/:id"].permissions },
      body: adminUpdateMcpServerSchema,
    },
    async ({ params, body }) => {
      return adminService.updateSystemMcpServer(params.id, body);
    },
  ),
);

// =========================================================================
// System skills (admin-managed library)
// =========================================================================

// GET /api/admin/skills — list system skills
app.get(
  ADMIN_API_BINDINGS["GET /skills"].path,
  h({ auth: { permissions: ADMIN_API_BINDINGS["GET /skills"].permissions } }, async () => {
    return adminService.listSystemSkills();
  }),
);

// GET /api/admin/skills/sync — DB mirror ↔ storage drift diff. Registered
// before `/skills/:name` so the static segment wins the match.
app.get(
  ADMIN_API_BINDINGS["GET /skills/sync"].path,
  h({ auth: { permissions: ADMIN_API_BINDINGS["GET /skills/sync"].permissions } }, async () => {
    return adminService.getSkillSyncStatus();
  }),
);

// POST /api/admin/skills/sync/align — reconcile the mirror to storage.
app.post(
  ADMIN_API_BINDINGS["POST /skills/sync/align"].path,
  h({ auth: { permissions: ADMIN_API_BINDINGS["POST /skills/sync/align"].permissions }, status: 200 }, async () => {
    return adminService.alignSkillSync();
  }),
);

// GET /api/admin/skills/:name — full detail (SKILL.md body + tree)
app.get(
  ADMIN_API_BINDINGS["GET /skills/:name"].path,
  h({ auth: { permissions: ADMIN_API_BINDINGS["GET /skills/:name"].permissions } }, async ({ params }) => {
    return adminService.getSystemSkillDetail(decodeURIComponent(params.name));
  }),
);

// GET /api/admin/skills/:name/file?path=… — read arbitrary file in skill
app.get(
  ADMIN_API_BINDINGS["GET /skills/:name/file"].path,
  h(
    {
      auth: { permissions: ADMIN_API_BINDINGS["GET /skills/:name/file"].permissions },
      query: z.object({ path: z.string().min(1) }),
    },
    async ({ params, validQuery }) => {
      const name = decodeURIComponent(params.name);
      const content = await adminService.readSystemSkillFile(name, validQuery.path);
      return { path: validQuery.path, content };
    },
  ),
);

// POST /api/admin/skills/upload — multipart zip upload into the system scope.
// h() can't access formData, so we use requireAuth + requireRoles + raw c
// (same pattern as routes/upload.ts and routes/skills.ts upload).
app.post(
  ADMIN_API_BINDINGS["POST /skills/upload"].path,
  requireAuth,
  requirePermission(...ADMIN_API_BINDINGS["POST /skills/upload"].permissions),
  async (c) => {
    const sessionUser = c.get("user");
    const formData = await c.req.formData();
    const file = formData.get("file");
    if (!file || !(file instanceof File)) {
      return c.json(err("VALIDATION", "No file provided"), 422);
    }
    if (file.size > MAX_SKILL_ZIP_BYTES) {
      return c.json(err("VALIDATION", `Zip exceeds ${MAX_SKILL_ZIP_BYTES} bytes`), 422);
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    let files;
    try {
      files = unzipToSkillFiles(buffer);
    } catch (e) {
      if (e instanceof UnzipError) {
        return c.json(err(e.code.toUpperCase(), e.message), 422);
      }
      throw e;
    }

    // Skill name comes from SKILL.md frontmatter — re-validated inside the
    // registry. We pre-probe here so the validation error can reference the
    // name from the failing archive.
    const skillMd = files.find((f) => f.relPath === "SKILL.md");
    if (!skillMd) return c.json(err("NO_SKILL_MD", "SKILL.md missing from archive"), 422);
    const nameMatch = /^---[\s\S]*?\nname:\s*([^\s\n]+)/m.exec(skillMd.content);
    const name = nameMatch?.[1]?.trim();
    if (!name) return c.json(err("NO_SKILL_NAME", "SKILL.md frontmatter must include `name:`"), 422);

    const result = await adminService.uploadSystemSkill(name, files, sessionUser.id);
    return c.json(ok(result), 201);
  },
);

// DELETE /api/admin/skills/:name — remove system skill (storage + cache)
app.delete(
  ADMIN_API_BINDINGS["DELETE /skills/:name"].path,
  h({ auth: { permissions: ADMIN_API_BINDINGS["DELETE /skills/:name"].permissions } }, async ({ params }) => {
    await adminService.deleteSystemSkill(decodeURIComponent(params.name));
  }),
);

// PATCH /api/admin/skills/:name — publish / unpublish (global enable flag).
// Storage is untouched; only the system_skill_setting row flips.
app.patch(
  ADMIN_API_BINDINGS["PATCH /skills/:name"].path,
  h(
    {
      auth: { permissions: ADMIN_API_BINDINGS["PATCH /skills/:name"].permissions },
      body: z.object({ enabled: z.boolean() }),
    },
    async ({ params, body }) => {
      const name = decodeURIComponent(params.name);
      await adminService.toggleSystemSkillEnabled(name, body.enabled);
      return { name, enabled: body.enabled };
    },
  ),
);

// PATCH /api/admin/skills/:name/cover — upload a cover image (multipart).
// h() can't read formData, so requireAuth + requireRoles + raw c (same pattern
// as the zip upload above).
app.patch(
  ADMIN_API_BINDINGS["PATCH /skills/:name/cover"].path,
  requireAuth,
  requirePermission(...ADMIN_API_BINDINGS["PATCH /skills/:name/cover"].permissions),
  async (c) => {
    const name = decodeURIComponent(c.req.param("name"));
    const formData = await c.req.formData();
    const file = formData.get("file");
    if (!file || !(file instanceof File)) {
      return c.json(err("VALIDATION", "No file provided"), 422);
    }
    if (!COVER_MIME.has(file.type)) {
      return c.json(err("VALIDATION", "Cover must be a PNG, JPEG, WebP, or GIF image"), 422);
    }
    if (file.size > MAX_COVER_BYTES) {
      return c.json(err("VALIDATION", `Cover exceeds ${MAX_COVER_BYTES} bytes`), 422);
    }
    const buffer = Buffer.from(await file.arrayBuffer());
    const result = await adminService.setSystemSkillCover(name, { buffer, filename: file.name, mediaType: file.type });
    return c.json(ok(result), 200);
  },
);

// DELETE /api/admin/skills/:name/cover — clear the uploaded cover.
app.delete(
  ADMIN_API_BINDINGS["DELETE /skills/:name/cover"].path,
  h({ auth: { permissions: ADMIN_API_BINDINGS["DELETE /skills/:name/cover"].permissions } }, async ({ params }) => {
    await adminService.removeSystemSkillCover(decodeURIComponent(params.name));
  }),
);

// PATCH /api/admin/skills/:name/meta — edit presentational frontmatter
// (category / example prompts) and rewrite SKILL.md.
app.patch(
  ADMIN_API_BINDINGS["PATCH /skills/:name/meta"].path,
  h(
    { auth: { permissions: ADMIN_API_BINDINGS["PATCH /skills/:name/meta"].permissions }, body: skillMetaPatchSchema },
    async ({ params, body }) => {
      return adminService.updateSystemSkillMeta(decodeURIComponent(params.name), body);
    },
  ),
);

// POST /api/admin/skills/refresh-cache — manual cache bust, e.g. after a
// CI-side publish to R2 that bypassed this admin UI.
app.post(
  ADMIN_API_BINDINGS["POST /skills/refresh-cache"].path,
  h({ auth: { permissions: ADMIN_API_BINDINGS["POST /skills/refresh-cache"].permissions }, status: 200 }, async () => {
    await adminService.refreshSystemSkillCache();
    return { ok: true };
  }),
);

// =========================================================================
// Schedules — read-mostly oversight + emergency force-disable
// =========================================================================

// GET /api/admin/schedules — paginated cross-user list
app.get(
  ADMIN_API_BINDINGS["GET /schedules"].path,
  h(
    { auth: { permissions: ADMIN_API_BINDINGS["GET /schedules"].permissions }, query: adminSchedulesQuerySchema },
    async ({ validQuery }) => {
      return adminService.listSchedules(validQuery);
    },
  ),
);

// GET /api/admin/schedules/stats — totals + stuck/failing/continuation counts
app.get(
  ADMIN_API_BINDINGS["GET /schedules/stats"].path,
  h({ auth: { permissions: ADMIN_API_BINDINGS["GET /schedules/stats"].permissions } }, async () => {
    return adminService.getScheduleStats();
  }),
);

// GET /api/admin/schedules/runs-by-day?days=7 — per-day per-status fire counts
app.get(
  ADMIN_API_BINDINGS["GET /schedules/runs-by-day"].path,
  h(
    {
      auth: { permissions: ADMIN_API_BINDINGS["GET /schedules/runs-by-day"].permissions },
      query: adminRunsByDayQuerySchema,
    },
    async ({ validQuery }) => {
      return adminService.getRunsByDay(validQuery.days);
    },
  ),
);

// POST /api/admin/schedules/:id/force-disable — emergency switch
app.post(
  ADMIN_API_BINDINGS["POST /schedules/:id/force-disable"].path,
  h(
    {
      auth: { permissions: ADMIN_API_BINDINGS["POST /schedules/:id/force-disable"].permissions },
      body: adminForceDisableScheduleSchema,
    },
    async ({ params, body }) => {
      await adminService.forceDisableSchedule(params.id, body.reason);
      return { ok: true };
    },
  ),
);

// =========================================================================
// Tasks — read-mostly oversight + emergency force-abort
// =========================================================================

// GET /api/admin/tasks — paginated cross-user list (metadata + token totals, no content)
app.get(
  ADMIN_API_BINDINGS["GET /tasks"].path,
  h(
    { auth: { permissions: ADMIN_API_BINDINGS["GET /tasks"].permissions }, query: adminTasksQuerySchema },
    async ({ validQuery }) => {
      return adminService.listTasks(validQuery);
    },
  ),
);

// GET /api/admin/tasks/stats — running / awaiting / failed(24h) / scheduled / token(24h) totals
app.get(
  ADMIN_API_BINDINGS["GET /tasks/stats"].path,
  h({ auth: { permissions: ADMIN_API_BINDINGS["GET /tasks/stats"].permissions } }, async () => {
    return adminService.getTaskStats();
  }),
);

const taskUsageService = createAdminTaskUsageService(createAdminTaskUsageRepository(db));
app.get(
  ADMIN_API_BINDINGS["GET /tasks/usage-overview"].path,
  h(
    {
      auth: { permissions: ADMIN_API_BINDINGS["GET /tasks/usage-overview"].permissions },
      query: adminRunsByDayQuerySchema,
    },
    async ({ validQuery }) => taskUsageService.getOverview(validQuery.days),
  ),
);

// GET /api/admin/tasks/runs-by-day?days=7 — per-day created counts bucketed by status
app.get(
  ADMIN_API_BINDINGS["GET /tasks/runs-by-day"].path,
  h(
    {
      auth: { permissions: ADMIN_API_BINDINGS["GET /tasks/runs-by-day"].permissions },
      query: adminRunsByDayQuerySchema,
    },
    async ({ validQuery }) => {
      return adminService.getTasksByDay(validQuery.days);
    },
  ),
);

// =========================================================================
// Analytics — aggregated usage stats
// =========================================================================

// GET /api/admin/analytics/summary?period=today
app.get(
  ADMIN_API_BINDINGS["GET /analytics/summary"].path,
  h(
    {
      auth: { permissions: ADMIN_API_BINDINGS["GET /analytics/summary"].permissions },
      query: adminAnalyticsPeriodSchema,
    },
    async ({ validQuery }) => {
      return adminService.getAnalyticsSummary(validQuery.period);
    },
  ),
);

// GET /api/admin/analytics/token-trend?period=today
app.get(
  ADMIN_API_BINDINGS["GET /analytics/token-trend"].path,
  h(
    {
      auth: { permissions: ADMIN_API_BINDINGS["GET /analytics/token-trend"].permissions },
      query: adminAnalyticsPeriodSchema,
    },
    async ({ validQuery }) => {
      return adminService.getAnalyticsTokenTrend(validQuery.period);
    },
  ),
);

// GET /api/admin/analytics/model-distribution?period=today
app.get(
  ADMIN_API_BINDINGS["GET /analytics/model-distribution"].path,
  h(
    {
      auth: { permissions: ADMIN_API_BINDINGS["GET /analytics/model-distribution"].permissions },
      query: adminAnalyticsPeriodSchema,
    },
    async ({ validQuery }) => {
      return adminService.getAnalyticsModelDistribution(validQuery.period);
    },
  ),
);

// GET /api/admin/analytics/top-users?period=today
app.get(
  ADMIN_API_BINDINGS["GET /analytics/top-users"].path,
  h(
    {
      auth: { permissions: ADMIN_API_BINDINGS["GET /analytics/top-users"].permissions },
      query: adminAnalyticsPeriodSchema,
    },
    async ({ validQuery }) => {
      return adminService.getAnalyticsTopUsers(validQuery.period);
    },
  ),
);

// GET /api/admin/analytics/daily-trend?period=today
app.get(
  ADMIN_API_BINDINGS["GET /analytics/daily-trend"].path,
  h(
    {
      auth: { permissions: ADMIN_API_BINDINGS["GET /analytics/daily-trend"].permissions },
      query: adminAnalyticsPeriodSchema,
    },
    async ({ validQuery }) => {
      return adminService.getAnalyticsDailyTrend(validQuery.period);
    },
  ),
);

// GET /api/admin/analytics/agent-usage?period=today
app.get(
  ADMIN_API_BINDINGS["GET /analytics/agent-usage"].path,
  h(
    {
      auth: { permissions: ADMIN_API_BINDINGS["GET /analytics/agent-usage"].permissions },
      query: adminAnalyticsPeriodSchema,
    },
    async ({ validQuery }) => {
      return adminService.getAnalyticsAgentUsage(validQuery.period);
    },
  ),
);

// GET /api/admin/evaluations/overview?days=30&source=all — rule-based agent quality metrics
app.get(
  ADMIN_API_BINDINGS["GET /evaluations/overview"].path,
  h(
    {
      auth: { permissions: ADMIN_API_BINDINGS["GET /evaluations/overview"].permissions },
      query: adminEvaluationQuerySchema,
    },
    async ({ validQuery }) => {
      return adminService.getEvaluationOverview(validQuery);
    },
  ),
);

// GET /api/admin/evaluations/tasks?days=30&source=all&signal=unsuccessful — tasks behind a metric
app.get(
  ADMIN_API_BINDINGS["GET /evaluations/tasks"].path,
  h(
    {
      auth: { permissions: ADMIN_API_BINDINGS["GET /evaluations/tasks"].permissions },
      query: adminEvaluationTasksQuerySchema,
    },
    async ({ validQuery }) => {
      return adminService.listEvaluationTasks(validQuery);
    },
  ),
);

// GET /api/admin/evaluations/tasks/by-version?days=30&source=all&configHash=abc123&modelSlug=... — tasks for a config version
app.get(
  ADMIN_API_BINDINGS["GET /evaluations/tasks/by-version"].path,
  h(
    {
      auth: { permissions: ADMIN_API_BINDINGS["GET /evaluations/tasks/by-version"].permissions },
      query: adminEvaluationVersionTasksQuerySchema,
    },
    async ({ validQuery }) => {
      return adminService.listTasksByVersion(validQuery);
    },
  ),
);

// GET /api/admin/tasks/:id — base metadata + usage tiles + step/subagent counts (no content)
app.get(
  ADMIN_API_BINDINGS["GET /tasks/:id"].path,
  h({ auth: { permissions: ADMIN_API_BINDINGS["GET /tasks/:id"].permissions } }, async ({ params }) => {
    return adminService.getTaskDetail(params.id);
  }),
);

// GET /api/admin/tasks/:id/steps — lazy per-step telemetry (Steps tab)
app.get(
  ADMIN_API_BINDINGS["GET /tasks/:id/steps"].path,
  h({ auth: { permissions: ADMIN_API_BINDINGS["GET /tasks/:id/steps"].permissions } }, async ({ params }) => {
    return adminService.getTaskSteps(params.id);
  }),
);

// GET /api/admin/tasks/:id/subagents — lazy subagent runs (Subagents tab)
app.get(
  ADMIN_API_BINDINGS["GET /tasks/:id/subagents"].path,
  h({ auth: { permissions: ADMIN_API_BINDINGS["GET /tasks/:id/subagents"].permissions } }, async ({ params }) => {
    return adminService.getTaskSubagents(params.id);
  }),
);

// GET /api/admin/tasks/:id/loadout — lazy system prompt + tool set (Loadout tab)
app.get(
  ADMIN_API_BINDINGS["GET /tasks/:id/loadout"].path,
  h({ auth: { permissions: ADMIN_API_BINDINGS["GET /tasks/:id/loadout"].permissions } }, async ({ params }) => {
    return adminService.getTaskLoadout(params.id);
  }),
);

// GET /api/admin/tasks/:id/context?step=N — lazy raw-vs-compacted assembly (Context tab).
// Read-only replay; optional step selects a compaction round (highlights what that round changed).
app.get(
  ADMIN_API_BINDINGS["GET /tasks/:id/context"].path,
  h(
    {
      auth: { permissions: ADMIN_API_BINDINGS["GET /tasks/:id/context"].permissions },
      query: adminTaskContextQuerySchema,
    },
    async ({ params, validQuery }) => {
      return adminService.getTaskContext(params.id, validQuery.step);
    },
  ),
);

// POST /api/admin/tasks/:id/context/evaluate — LLM-as-judge on one part's compaction (Context tab),
// STREAMED as a structured object. Raw handler (not h()) so it can pipe the stream via
// toTextStreamResponse() for the client's useObject; auth mirrors h({ auth: { permissions: ["tasks:read","tasks:manage","evaluations:read"] } }).
app.post(
  ADMIN_API_BINDINGS["POST /tasks/:id/context/evaluate"].path,
  requireAuth,
  requirePermission(...ADMIN_API_BINDINGS["POST /tasks/:id/context/evaluate"].permissions),
  async (c) => {
    const { partKey } = adminCompactionEvalRequestSchema.parse(await c.req.json());
    const result = await adminService.streamCompactionEval(c.req.param("id"), partKey);
    return result.toTextStreamResponse();
  },
);

// POST /api/admin/tasks/:id/judge — on-demand LLM judge for a single finished task.
// Idempotent: returns the existing verdict if the task has already been judged.
app.post(
  ADMIN_API_BINDINGS["POST /tasks/:id/judge"].path,
  h({ auth: { permissions: ADMIN_API_BINDINGS["POST /tasks/:id/judge"].permissions } }, async ({ params }) => {
    return judgeTaskById(params.id);
  }),
);

app.get(
  ADMIN_API_BINDINGS["GET /tasks/:id/evaluation-evidence"].path,
  h(
    { auth: { permissions: ADMIN_API_BINDINGS["GET /tasks/:id/evaluation-evidence"].permissions } },
    async ({ params }) => {
      return adminService.getTaskEvaluationEvidence(params.id);
    },
  ),
);

// GET /api/admin/tasks/:id/run-eval — fetch the deep run evaluation (null when none exists)
app.get(
  ADMIN_API_BINDINGS["GET /tasks/:id/run-eval"].path,
  h({ auth: { permissions: ADMIN_API_BINDINGS["GET /tasks/:id/run-eval"].permissions } }, async ({ params }) => {
    return adminService.getTaskRunEval(params.id);
  }),
);

// POST /api/admin/tasks/:id/run-eval — trigger a deep run evaluation (fire-and-forget)
app.post(
  ADMIN_API_BINDINGS["POST /tasks/:id/run-eval"].path,
  h({ auth: { permissions: ADMIN_API_BINDINGS["POST /tasks/:id/run-eval"].permissions } }, async ({ params }) => {
    return adminService.requestTaskRunJudge(params.id);
  }),
);

// POST /api/admin/tasks/:id/benchmark — set or clear the benchmark flag on a task.
app.post(
  ADMIN_API_BINDINGS["POST /tasks/:id/benchmark"].path,
  h(
    {
      auth: { permissions: ADMIN_API_BINDINGS["POST /tasks/:id/benchmark"].permissions },
      body: adminSetTaskBenchmarkSchema,
    },
    async ({ params, body }) => {
      await adminService.setTaskBenchmark(params.id, body.benchmark);
      return { ok: true };
    },
  ),
);

// POST /api/admin/tasks/judge-batch — fire-and-forget: enqueue judge eval for all unseen benchmark tasks.
app.post(
  ADMIN_API_BINDINGS["POST /tasks/judge-batch"].path,
  h({ auth: { permissions: ADMIN_API_BINDINGS["POST /tasks/judge-batch"].permissions } }, async () => {
    return adminService.judgeTasksBatch();
  }),
);

// POST /api/admin/tasks/:id/force-abort — emergency stop for a runaway task.
// Service writes the durable verdict; here we additionally deliver the in-flight
// AbortSignal and notify the owner over WS, mirroring taskOrchestrator.abort.
app.post(
  ADMIN_API_BINDINGS["POST /tasks/:id/force-abort"].path,
  h(
    {
      auth: { permissions: ADMIN_API_BINDINGS["POST /tasks/:id/force-abort"].permissions },
      body: adminForceAbortTaskSchema,
    },
    async ({ params, body }) => {
      const { ownerId } = await adminService.forceAbortTask(params.id, body.reason);
      if (ownerId) {
        abortManager.abort(params.id);
        wsHub.sendToUser(ownerId, { type: "task:event", taskId: params.id, kind: "aborted", finishReason: "abort" });
      }
      return { ok: true };
    },
  ),
);

// =========================================================================
// Roles & Permissions (RBAC)
// =========================================================================

// ── permission catalog (groups → permissions) ──
// GET /api/admin/rbac/permission-groups
app.get(
  ADMIN_API_BINDINGS["GET /rbac/permission-groups"].path,
  h({ auth: { permissions: ADMIN_API_BINDINGS["GET /rbac/permission-groups"].permissions } }, async () => {
    return rbacService.listPermissionGroups();
  }),
);

// POST /api/admin/rbac/permission-groups
app.post(
  ADMIN_API_BINDINGS["POST /rbac/permission-groups"].path,
  h(
    {
      auth: { permissions: ADMIN_API_BINDINGS["POST /rbac/permission-groups"].permissions },
      body: newPermissionGroupSchema,
      status: 201,
    },
    async ({ body }) => {
      return rbacService.createPermissionGroup(body);
    },
  ),
);

// PATCH /api/admin/rbac/permission-groups/:id
app.patch(
  ADMIN_API_BINDINGS["PATCH /rbac/permission-groups/:id"].path,
  h(
    {
      auth: { permissions: ADMIN_API_BINDINGS["PATCH /rbac/permission-groups/:id"].permissions },
      body: permissionGroupUpdateSchema,
    },
    async ({ params, body }) => {
      await rbacService.updatePermissionGroup(params.id, body);
      return null;
    },
  ),
);

// DELETE /api/admin/rbac/permission-groups/:id
app.delete(
  ADMIN_API_BINDINGS["DELETE /rbac/permission-groups/:id"].path,
  h(
    { auth: { permissions: ADMIN_API_BINDINGS["DELETE /rbac/permission-groups/:id"].permissions } },
    async ({ params }) => {
      await rbacService.deletePermissionGroup(params.id);
      return null;
    },
  ),
);

// POST /api/admin/rbac/permissions
app.post(
  ADMIN_API_BINDINGS["POST /rbac/permissions"].path,
  h(
    {
      auth: { permissions: ADMIN_API_BINDINGS["POST /rbac/permissions"].permissions },
      body: newPermissionSchema,
      status: 201,
    },
    async ({ body }) => {
      return rbacService.createPermission(body);
    },
  ),
);

// PATCH /api/admin/rbac/permissions/:key — :key is the permission key, e.g. users:read
app.patch(
  ADMIN_API_BINDINGS["PATCH /rbac/permissions/:key"].path,
  h(
    {
      auth: { permissions: ADMIN_API_BINDINGS["PATCH /rbac/permissions/:key"].permissions },
      body: permissionUpdateSchema,
    },
    async ({ params, body }) => {
      await rbacService.updatePermission(params.key, body);
      return null;
    },
  ),
);

// DELETE /api/admin/rbac/permissions/:key
app.delete(
  ADMIN_API_BINDINGS["DELETE /rbac/permissions/:key"].path,
  h({ auth: { permissions: ADMIN_API_BINDINGS["DELETE /rbac/permissions/:key"].permissions } }, async ({ params }) => {
    await rbacService.deletePermission(params.key);
    return null;
  }),
);

// ── roles ──
// GET /api/admin/rbac/roles
app.get(
  ADMIN_API_BINDINGS["GET /rbac/roles"].path,
  h({ auth: { permissions: ADMIN_API_BINDINGS["GET /rbac/roles"].permissions } }, async () => {
    return rbacService.listRoles();
  }),
);

// POST /api/admin/rbac/roles
app.post(
  ADMIN_API_BINDINGS["POST /rbac/roles"].path,
  h(
    { auth: { permissions: ADMIN_API_BINDINGS["POST /rbac/roles"].permissions }, body: newRoleSchema, status: 201 },
    async ({ body, user }) => {
      return rbacService.createRole(body, user.id);
    },
  ),
);

// PATCH /api/admin/rbac/roles/:id
app.patch(
  ADMIN_API_BINDINGS["PATCH /rbac/roles/:id"].path,
  h(
    { auth: { permissions: ADMIN_API_BINDINGS["PATCH /rbac/roles/:id"].permissions }, body: roleUpdateSchema },
    async ({ params, body, user }) => {
      await rbacService.updateRole(params.id, body, user.id);
      return null;
    },
  ),
);

// DELETE /api/admin/rbac/roles/:id
app.delete(
  ADMIN_API_BINDINGS["DELETE /rbac/roles/:id"].path,
  h({ auth: { permissions: ADMIN_API_BINDINGS["DELETE /rbac/roles/:id"].permissions } }, async ({ params, user }) => {
    await rbacService.deleteRole(params.id, user.id);
    return null;
  }),
);

// ── user role grants ──
// GET /api/admin/rbac/users/:userId/roles
app.get(
  ADMIN_API_BINDINGS["GET /rbac/users/:userId/roles"].path,
  h({ auth: { permissions: ADMIN_API_BINDINGS["GET /rbac/users/:userId/roles"].permissions } }, async ({ params }) => {
    const grants = await rbacService.listUserRoles(params.userId);
    return grants.map((g) => ({
      id: g.id,
      userId: g.userId,
      roleId: g.roleId,
      source: g.source,
      ruleId: g.ruleId,
      expiresAt: g.expiresAt?.toISOString() ?? null,
      reason: g.reason,
      grantedBy: g.grantedBy,
      grantedAt: g.grantedAt.toISOString(),
      reviewStatus: g.reviewStatus,
    }));
  }),
);

// POST /api/admin/rbac/users/:userId/roles
const grantRoleSchema = z.object({
  roleId: z.string().min(1),
  expiresAt: z.string().datetime().optional(),
  reason: z.string().nullish(),
});
app.post(
  ADMIN_API_BINDINGS["POST /rbac/users/:userId/roles"].path,
  h(
    {
      auth: { permissions: ADMIN_API_BINDINGS["POST /rbac/users/:userId/roles"].permissions },
      body: grantRoleSchema,
      status: 201,
    },
    async ({ params, body, user }) => {
      await rbacService.grantRoleManual(params.userId, body.roleId, {
        grantedBy: user.id,
        expiresAt: body.expiresAt ? new Date(body.expiresAt) : null,
        reason: body.reason ?? null,
      });
      return null;
    },
  ),
);

// DELETE /api/admin/rbac/users/:userId/roles/:roleId
app.post(
  ADMIN_API_BINDINGS["POST /rbac/users/:userId/roles/:roleId/review"].path,
  h(
    {
      auth: { permissions: ADMIN_API_BINDINGS["POST /rbac/users/:userId/roles/:roleId/review"].permissions },
      body: rbacGrantReviewSchema,
    },
    async ({ params, body, user }) => {
      await rbacService.confirmGrantReview(params.userId, params.roleId, body.expectedVersion, user.id);
      return null;
    },
  ),
);
app.delete(
  ADMIN_API_BINDINGS["DELETE /rbac/users/:userId/roles/:roleId"].path,
  h(
    { auth: { permissions: ADMIN_API_BINDINGS["DELETE /rbac/users/:userId/roles/:roleId"].permissions } },
    async ({ params, user }) => {
      await rbacService.revokeRoleManual(params.userId, params.roleId, user.id);
      return null;
    },
  ),
);

// ── orgs ──
// GET /api/admin/rbac/orgs
app.get(
  ADMIN_API_BINDINGS["GET /rbac/orgs"].path,
  h({ auth: { permissions: ADMIN_API_BINDINGS["GET /rbac/orgs"].permissions } }, async () => {
    return rbacService.listOrgs();
  }),
);

// POST /api/admin/rbac/orgs
app.post(
  ADMIN_API_BINDINGS["POST /rbac/orgs"].path,
  h(
    { auth: { permissions: ADMIN_API_BINDINGS["POST /rbac/orgs"].permissions }, body: newOrgSchema, status: 201 },
    async ({ body, user }) => {
      return rbacService.createOrg(body, user.id);
    },
  ),
);

// PATCH /api/admin/rbac/orgs/:id
app.patch(
  ADMIN_API_BINDINGS["PATCH /rbac/orgs/:id"].path,
  h(
    { auth: { permissions: ADMIN_API_BINDINGS["PATCH /rbac/orgs/:id"].permissions }, body: orgUpdateSchema },
    async ({ params, body, user }) => {
      await rbacService.updateOrg(params.id, body, user.id);
      return null;
    },
  ),
);

// DELETE /api/admin/rbac/orgs/:id
app.delete(
  ADMIN_API_BINDINGS["DELETE /rbac/orgs/:id"].path,
  h({ auth: { permissions: ADMIN_API_BINDINGS["DELETE /rbac/orgs/:id"].permissions } }, async ({ params, user }) => {
    await rbacService.deleteOrg(params.id, user.id);
    return null;
  }),
);

// GET /api/admin/rbac/orgs/:id/members
app.get(
  ADMIN_API_BINDINGS["GET /rbac/orgs/:id/members"].path,
  h({ auth: { permissions: ADMIN_API_BINDINGS["GET /rbac/orgs/:id/members"].permissions } }, async ({ params }) => {
    return rbacService.listOrgMembers(params.id);
  }),
);

// POST /api/admin/rbac/orgs/:id/members
app.post(
  ADMIN_API_BINDINGS["POST /rbac/orgs/:id/members"].path,
  h(
    {
      auth: { permissions: ADMIN_API_BINDINGS["POST /rbac/orgs/:id/members"].permissions },
      body: addOrgMemberSchema,
      status: 201,
    },
    async ({ params, body, user }) => {
      await rbacService.addOrgMember(params.id, body.userId, user.id);
      return null;
    },
  ),
);

// DELETE /api/admin/rbac/orgs/:id/members/:userId
app.delete(
  ADMIN_API_BINDINGS["DELETE /rbac/orgs/:id/members/:userId"].path,
  h(
    { auth: { permissions: ADMIN_API_BINDINGS["DELETE /rbac/orgs/:id/members/:userId"].permissions } },
    async ({ params, user }) => {
      await rbacService.removeOrgMember(params.id, params.userId, user.id);
      return null;
    },
  ),
);

// ── rules ──
// GET /api/admin/rbac/rules
app.get(
  ADMIN_API_BINDINGS["GET /rbac/rules"].path,
  h({ auth: { permissions: ADMIN_API_BINDINGS["GET /rbac/rules"].permissions } }, async () => {
    return rbacService.listRulesAdmin();
  }),
);

// POST /api/admin/rbac/rules
app.post(
  ADMIN_API_BINDINGS["POST /rbac/rules"].path,
  h(
    { auth: { permissions: ADMIN_API_BINDINGS["POST /rbac/rules"].permissions }, body: newRuleSchema, status: 201 },
    async ({ body, user }) => {
      return rbacService.createRuleAdmin(body, user.id);
    },
  ),
);

// PATCH /api/admin/rbac/rules/:id
app.patch(
  ADMIN_API_BINDINGS["PATCH /rbac/rules/:id"].path,
  h(
    { auth: { permissions: ADMIN_API_BINDINGS["PATCH /rbac/rules/:id"].permissions }, body: ruleUpdateSchema },
    async ({ params, body, user }) => {
      await rbacService.updateRuleAdmin(params.id, body, user.id);
      return null;
    },
  ),
);

// DELETE /api/admin/rbac/rules/:id
app.delete(
  ADMIN_API_BINDINGS["DELETE /rbac/rules/:id"].path,
  h({ auth: { permissions: ADMIN_API_BINDINGS["DELETE /rbac/rules/:id"].permissions } }, async ({ params, user }) => {
    await rbacService.deleteRuleAdmin(params.id, user.id);
    return null;
  }),
);

// ── overview / matrix / check / orgs-tree (Phase B) ──
app.get(
  ADMIN_API_BINDINGS["GET /rbac/directory"].path,
  h({ auth: { permissions: ADMIN_API_BINDINGS["GET /rbac/directory"].permissions } }, () => rbacService.getDirectory()),
);
app.post(
  ADMIN_API_BINDINGS["POST /rbac/rules/preview"].path,
  h(
    { auth: { permissions: ADMIN_API_BINDINGS["POST /rbac/rules/preview"].permissions }, body: rbacRulePreviewSchema },
    ({ body }) => rbacService.previewRule(body),
  ),
);
app.post(
  ADMIN_API_BINDINGS["POST /rbac/memberships"].path,
  h(
    { auth: { permissions: ADMIN_API_BINDINGS["POST /rbac/memberships"].permissions }, body: rbacMembershipSchema },
    async ({ body, user }) => {
      await rbacService.changeMembership(body, user.id);
      return null;
    },
  ),
);

// GET /api/admin/rbac/summary
app.get(
  ADMIN_API_BINDINGS["GET /rbac/summary"].path,
  h({ auth: { permissions: ADMIN_API_BINDINGS["GET /rbac/summary"].permissions } }, async () => {
    return rbacService.getSummary();
  }),
);

// GET /api/admin/rbac/users/:userId/access
app.get(
  ADMIN_API_BINDINGS["GET /rbac/users/:userId/access"].path,
  h({ auth: { permissions: ADMIN_API_BINDINGS["GET /rbac/users/:userId/access"].permissions } }, async ({ params }) => {
    return rbacService.getUserAccess(params.userId);
  }),
);

// GET /api/admin/rbac/matrix
app.get(
  ADMIN_API_BINDINGS["GET /rbac/matrix"].path,
  h({ auth: { permissions: ADMIN_API_BINDINGS["GET /rbac/matrix"].permissions } }, async () => {
    return rbacService.getMatrix();
  }),
);

// GET /api/admin/rbac/check?userId=&permissionId=
app.get(
  ADMIN_API_BINDINGS["GET /rbac/check"].path,
  h(
    { auth: { permissions: ADMIN_API_BINDINGS["GET /rbac/check"].permissions }, query: rbacCheckQuerySchema },
    async ({ validQuery }) => {
      return rbacService.checkPermission(validQuery.userId, validQuery.permissionId);
    },
  ),
);

// GET /api/admin/rbac/orgs/tree?parentId=
app.get(
  ADMIN_API_BINDINGS["GET /rbac/orgs/tree"].path,
  h(
    { auth: { permissions: ADMIN_API_BINDINGS["GET /rbac/orgs/tree"].permissions }, query: rbacOrgTreeQuerySchema },
    async ({ validQuery }) => {
      return rbacService.getOrgsTree(validQuery.parentId ?? null);
    },
  ),
);

// GET /api/admin/rbac/change-requests/:id/preview
app.get(
  ADMIN_API_BINDINGS["GET /rbac/change-requests/:id/preview"].path,
  h(
    { auth: { permissions: ADMIN_API_BINDINGS["GET /rbac/change-requests/:id/preview"].permissions } },
    async ({ params }) => {
      return rbacService.previewChangeRequest(Number(params.id));
    },
  ),
);

// ── audit log ──
// GET /api/admin/rbac/audit-log
app.get(
  ADMIN_API_BINDINGS["GET /rbac/audit-log"].path,
  h(
    { auth: { permissions: ADMIN_API_BINDINGS["GET /rbac/audit-log"].permissions }, query: rbacAuditQuerySchema },
    async ({ validQuery }) => {
      return rbacService.queryAuditLog(validQuery);
    },
  ),
);

// ── HR sync webhooks ──
// POST /api/admin/rbac/hr-sync/join
app.post(
  ADMIN_API_BINDINGS["POST /rbac/hr-sync/join"].path,
  h(
    { auth: { permissions: ADMIN_API_BINDINGS["POST /rbac/hr-sync/join"].permissions }, body: hrJoinSchema },
    async ({ body, user }) => {
      await rbacService.onUserJoin(body.userId, user.id);
      return null;
    },
  ),
);

// POST /api/admin/rbac/hr-sync/move
app.post(
  ADMIN_API_BINDINGS["POST /rbac/hr-sync/move"].path,
  h(
    { auth: { permissions: ADMIN_API_BINDINGS["POST /rbac/hr-sync/move"].permissions }, body: hrMoveSchema },
    async ({ body, user }) => {
      await rbacService.onUserMove(body.userId, body.newOrgId, user.id);
      return null;
    },
  ),
);

// POST /api/admin/rbac/hr-sync/disable
app.post(
  ADMIN_API_BINDINGS["POST /rbac/hr-sync/disable"].path,
  h(
    { auth: { permissions: ADMIN_API_BINDINGS["POST /rbac/hr-sync/disable"].permissions }, body: hrDisableSchema },
    async ({ body, user }) => {
      const count = await rbacService.onUserDisable(body.userId, user.id);
      return { revoked: count };
    },
  ),
);

// ── draft ──
// GET /api/admin/rbac/draft
app.get(
  ADMIN_API_BINDINGS["GET /rbac/draft"].path,
  h({ auth: { permissions: ADMIN_API_BINDINGS["GET /rbac/draft"].permissions } }, async ({ user }) => {
    return rbacService.getDraft(user.id);
  }),
);

// PUT /api/admin/rbac/draft
app.put(
  ADMIN_API_BINDINGS["PUT /rbac/draft"].path,
  h(
    { auth: { permissions: ADMIN_API_BINDINGS["PUT /rbac/draft"].permissions }, body: rbacDraftSaveSchema },
    async ({ body, user }) => {
      await rbacService.saveDraft(user.id, body.draft as RbacChangeSet, body.baseVersion as number, body.roleId);
      return null;
    },
  ),
);

// DELETE /api/admin/rbac/draft
app.delete(
  ADMIN_API_BINDINGS["DELETE /rbac/draft"].path,
  h(
    { auth: { permissions: ADMIN_API_BINDINGS["DELETE /rbac/draft"].permissions }, query: rbacDraftScopeSchema },
    async ({ user, query }) => {
      await rbacService.clearDraft(user.id, query.roleId);
      return null;
    },
  ),
);

// POST /api/admin/rbac/draft/submit
app.post(
  ADMIN_API_BINDINGS["POST /rbac/draft/submit"].path,
  h(
    {
      auth: { permissions: ADMIN_API_BINDINGS["POST /rbac/draft/submit"].permissions },
      body: rbacSubmitDraftSchema,
      status: 201,
    },
    async ({ body, user }) => {
      return rbacService.submitDraft(user.id, body);
    },
  ),
);

// ── change requests ──
// GET /api/admin/rbac/change-requests
app.get(
  ADMIN_API_BINDINGS["GET /rbac/change-requests"].path,
  h(
    {
      auth: { permissions: ADMIN_API_BINDINGS["GET /rbac/change-requests"].permissions },
      query: rbacChangeRequestQuerySchema,
    },
    async ({ validQuery }) => {
      return rbacService.listChangeRequests(validQuery);
    },
  ),
);

// GET /api/admin/rbac/change-requests/:id
app.get(
  ADMIN_API_BINDINGS["GET /rbac/change-requests/:id"].path,
  h({ auth: { permissions: ADMIN_API_BINDINGS["GET /rbac/change-requests/:id"].permissions } }, async ({ params }) => {
    return rbacService.getChangeRequestDetail(Number(params.id));
  }),
);

// POST /api/admin/rbac/change-requests/:id/approve
app.post(
  ADMIN_API_BINDINGS["POST /rbac/change-requests/:id/approve"].path,
  h(
    {
      auth: { permissions: ADMIN_API_BINDINGS["POST /rbac/change-requests/:id/approve"].permissions },
      body: rbacApproveSchema,
    },
    async ({ params, user, body }) => {
      await rbacService.approveChangeRequest(Number(params.id), user.id, body);
      return null;
    },
  ),
);

// POST /api/admin/rbac/change-requests/:id/reject
app.post(
  ADMIN_API_BINDINGS["POST /rbac/change-requests/:id/reject"].path,
  h(
    {
      auth: { permissions: ADMIN_API_BINDINGS["POST /rbac/change-requests/:id/reject"].permissions },
      body: rbacRejectSchema,
    },
    async ({ params, user, body }) => {
      await rbacService.rejectChangeRequest(Number(params.id), user.id, body.reason);
      return null;
    },
  ),
);

// POST /api/admin/rbac/change-requests/:id/withdraw
app.post(
  ADMIN_API_BINDINGS["POST /rbac/change-requests/:id/withdraw"].path,
  h(
    { auth: { permissions: ADMIN_API_BINDINGS["POST /rbac/change-requests/:id/withdraw"].permissions } },
    async ({ params, user }) => {
      await rbacService.withdrawChangeRequest(Number(params.id), user.id);
      return null;
    },
  ),
);

// =========================================================================
// Global app settings (the deployment-wide defaults server-created tasks bind)
// =========================================================================

// GET /api/admin/settings
app.get(
  ADMIN_API_BINDINGS["GET /settings"].path,
  h({ auth: { permissions: ADMIN_API_BINDINGS["GET /settings"].permissions } }, async () =>
    settingService.getSettings(),
  ),
);

// PATCH /api/admin/settings
app.patch(
  ADMIN_API_BINDINGS["PATCH /settings"].path,
  h(
    { auth: { permissions: ADMIN_API_BINDINGS["PATCH /settings"].permissions }, body: updateAppSettingsSchema },
    async ({ body }) => settingService.update(body),
  ),
);

// =========================================================================
// Studio — agent authoring preview
// =========================================================================

const studioService = createAdminStudioService(
  createStudioRepository(db),
  serverServices.agent,
  createChatService(serverRepos.chat),
);
app.get(
  ADMIN_API_BINDINGS["GET /studio/:agentId"].path,
  h({ auth: { permissions: ADMIN_API_BINDINGS["GET /studio/:agentId"].permissions } }, ({ params }) =>
    studioService.get(params.agentId),
  ),
);
app.patch(
  ADMIN_API_BINDINGS["PATCH /studio/:agentId"].path,
  h(
    { auth: { permissions: ADMIN_API_BINDINGS["PATCH /studio/:agentId"].permissions }, body: studioSaveSchema },
    ({ params, body }) => studioService.save(params.agentId, body),
  ),
);
app.post(
  ADMIN_API_BINDINGS["POST /studio/:agentId/preview"].path,
  h(
    {
      auth: { permissions: ADMIN_API_BINDINGS["POST /studio/:agentId/preview"].permissions },
      body: studioPreviewSchema,
      status: 201,
    },
    ({ user, params, body }) => studioService.preview(user.id, params.agentId, body),
  ),
);
app.post(
  ADMIN_API_BINDINGS["POST /studio/:agentId/review"].path,
  h(
    { auth: { permissions: ADMIN_API_BINDINGS["POST /studio/:agentId/review"].permissions }, body: studioReviewSchema },
    ({ user, params, body }) => studioService.review(user.id, params.agentId, body),
  ),
);
app.post(
  ADMIN_API_BINDINGS["POST /studio/:agentId/publish"].path,
  h(
    {
      auth: { permissions: ADMIN_API_BINDINGS["POST /studio/:agentId/publish"].permissions },
      body: studioPublishSchema,
    },
    ({ user, params, body }) => studioService.publish(user.id, params.agentId, body),
  ),
);
export default app;
