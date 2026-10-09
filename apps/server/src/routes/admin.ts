import { Hono } from "hono";
import { z } from "zod";

import {
  adminAdjustCreditsSchema,
  adminCompactionEvalRequestSchema,
  adminCreateInvitationCodesSchema,
  adminCreateMcpServerSchema,
  adminCreateModelSchema,
  adminEvaluationQuerySchema,
  adminEvaluationTasksQuerySchema,
  adminEvaluationVersionTasksQuerySchema,
  adminForceAbortTaskSchema,
  adminForceDisableScheduleSchema,
  adminSetTaskBenchmarkSchema,
  adminModelLookupQuerySchema,
  adminRunsByDayQuerySchema,
  adminSchedulesQuerySchema,
  adminSetSubscriptionSchema,
  adminTaskContextQuerySchema,
  adminTasksQuerySchema,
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
  newPermissionGroupSchema,
  newPermissionSchema,
  newRoleSchema,
  ok,
  permissionGroupUpdateSchema,
  permissionUpdateSchema,
  roleUpdateSchema,
  skillMetaPatchSchema,
  updateAppSettingsSchema,
} from "@aibuddy/common";
import { createChatService } from "@aibuddy/core";
import { UnzipError, unzipToSkillFiles } from "@aibuddy/skill";

import { abortManager } from "@/lib/abort-manager";
import { h } from "@/lib/h";
import { getQueues, QUEUE_NAMES } from "@/lib/queues";
import type { AppEnv } from "@/lib/types";
import { wsHub } from "@/lib/ws-hub";
import { requireAuth } from "@/middleware/auth";
import { requireRoles } from "@/middleware/require-roles";
import { serverRepos, serverServices } from "@/service-registry";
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

// =========================================================================
// Users
// =========================================================================

// GET /api/admin/users
app.get(
  "/users",
  h({ auth: ["admin"], query: adminUsersQuerySchema }, async ({ validQuery }) => {
    return adminService.listUsers(validQuery);
  }),
);

// GET /api/admin/users/:id
app.get(
  "/users/:id",
  h({ auth: ["admin"] }, async ({ params }) => {
    return adminService.getUser(params.id);
  }),
);

// PATCH /api/admin/users/:id
app.patch(
  "/users/:id",
  h({ auth: ["admin"], body: adminUpdateUserSchema }, async ({ params, body }) => {
    return adminService.updateUser(params.id, body);
  }),
);

// GET /api/admin/users/:id/sessions
app.get(
  "/users/:id/sessions",
  h({ auth: ["admin"], query: adminUserSessionsQuerySchema }, async ({ params, validQuery }) => {
    return adminService.listUserSessions(params.id, validQuery);
  }),
);

// DELETE /api/admin/users/:id/sessions — revoke all sessions for this user
app.delete(
  "/users/:id/sessions",
  h({ auth: ["admin"] }, async ({ params }) => {
    return adminService.revokeAllUserSessions(params.id);
  }),
);

// DELETE /api/admin/users/:id/sessions/:sessionId — revoke a single session
app.delete(
  "/users/:id/sessions/:sessionId",
  h({ auth: ["admin"] }, async ({ params }) => {
    await adminService.revokeUserSession(params.id, params.sessionId);
    return { ok: true };
  }),
);

// GET /api/admin/users/:id/credits — balance + paginated ledger
app.get(
  "/users/:id/credits",
  h({ auth: ["admin"], query: adminUserCreditsQuerySchema }, async ({ params, validQuery }) => {
    return adminService.getUserCredits(params.id, validQuery);
  }),
);

// POST /api/admin/users/:id/credits — adjust credits for this user
app.post(
  "/users/:id/credits",
  h({ auth: ["admin"], body: adminUserCreditsAdjustSchema }, async ({ params, body }) => {
    return adminService.adjustCredits({ userId: params.id, amount: body.amount, description: body.description });
  }),
);

// GET /api/admin/users/:id/activity-summary — counts + paginated tasks
app.get(
  "/users/:id/activity-summary",
  h({ auth: ["admin"], query: adminUserActivityQuerySchema }, async ({ params, validQuery }) => {
    return adminService.getUserActivitySummary(params.id, validQuery);
  }),
);

// =========================================================================
// Agents — admin sees both active + inactive (regular /api/agents filters)
// =========================================================================

// GET /api/admin/agents
app.get(
  "/agents",
  h({ auth: ["admin"] }, async () => {
    return agentService.listAll();
  }),
);

// =========================================================================
// Models
// =========================================================================

// GET /api/admin/models
app.get(
  "/models",
  h({ auth: ["admin"] }, async () => {
    return adminService.listModels();
  }),
);

// GET /api/admin/models/lookup?id=openai/gpt-5
app.get(
  "/models/lookup",
  h({ auth: ["admin"], query: adminModelLookupQuerySchema }, async ({ validQuery }) => {
    return adminService.lookupModel(validQuery.id);
  }),
);

// POST /api/admin/models
app.post(
  "/models",
  h({ auth: ["admin"], body: adminCreateModelSchema, status: 201 }, async ({ body }) => {
    return adminService.createModel(body);
  }),
);

// PATCH /api/admin/models/:id
app.patch(
  "/models/:id",
  h({ auth: ["admin"], body: adminUpdateModelSchema }, async ({ params, body }) => {
    return adminService.updateModel(params.id, body);
  }),
);

// DELETE /api/admin/models/:id
app.delete(
  "/models/:id",
  h({ auth: ["admin"] }, async ({ params }) => {
    return adminService.deleteModel(params.id);
  }),
);

// =========================================================================
// Tier Configs
// =========================================================================

// GET /api/admin/tier-configs
app.get(
  "/tier-configs",
  h({ auth: ["admin"] }, async () => {
    return adminService.listTierConfigs();
  }),
);

// PATCH /api/admin/tier-configs/:tier
app.patch(
  "/tier-configs/:tier",
  h({ auth: ["admin"], body: adminUpdateTierConfigSchema }, async ({ params, body }) => {
    return adminService.updateTierConfig(params.tier, body);
  }),
);

// =========================================================================
// Invitation Codes
// =========================================================================

// GET /api/admin/invitation-codes
app.get(
  "/invitation-codes",
  h({ auth: ["admin"] }, async () => {
    return adminService.listInvitationCodes();
  }),
);

// POST /api/admin/invitation-codes
app.post(
  "/invitation-codes",
  h({ auth: ["admin"], body: adminCreateInvitationCodesSchema, status: 201 }, async ({ user, body }) => {
    return adminService.createInvitationCodes(user.id, body);
  }),
);

// PATCH /api/admin/invitation-codes/:id
app.patch(
  "/invitation-codes/:id",
  h({ auth: ["admin"], body: adminUpdateInvitationCodeSchema }, async ({ params, body }) => {
    return adminService.updateInvitationCode(params.id, body);
  }),
);

// =========================================================================
// Credits
// =========================================================================

// POST /api/admin/credits
app.post(
  "/credits",
  h({ auth: ["admin"], body: adminAdjustCreditsSchema }, async ({ body }) => {
    return adminService.adjustCredits(body);
  }),
);

// =========================================================================
// Subscriptions
// =========================================================================

// PATCH /api/admin/subscriptions
app.patch(
  "/subscriptions",
  h({ auth: ["admin"], body: adminSetSubscriptionSchema }, async ({ body }) => {
    return adminService.setSubscription(body);
  }),
);

// =========================================================================
// MCP Servers (system scope)
// =========================================================================

// GET /api/admin/mcp-servers
app.get(
  "/mcp-servers",
  h({ auth: ["admin"] }, async () => {
    return adminService.listSystemMcpServers();
  }),
);

// POST /api/admin/mcp-servers
app.post(
  "/mcp-servers",
  h({ auth: ["admin"], body: adminCreateMcpServerSchema, status: 201 }, async ({ body }) => {
    return adminService.createSystemMcpServer(body);
  }),
);

// PATCH /api/admin/mcp-servers/:id
app.patch(
  "/mcp-servers/:id",
  h({ auth: ["admin"], body: adminUpdateMcpServerSchema }, async ({ params, body }) => {
    return adminService.updateSystemMcpServer(params.id, body);
  }),
);

// =========================================================================
// System skills (admin-managed library)
// =========================================================================

// GET /api/admin/skills — list system skills
app.get(
  "/skills",
  h({ auth: ["admin"] }, async () => {
    return adminService.listSystemSkills();
  }),
);

// GET /api/admin/skills/sync — DB mirror ↔ storage drift diff. Registered
// before `/skills/:name` so the static segment wins the match.
app.get(
  "/skills/sync",
  h({ auth: ["admin"] }, async () => {
    return adminService.getSkillSyncStatus();
  }),
);

// POST /api/admin/skills/sync/align — reconcile the mirror to storage.
app.post(
  "/skills/sync/align",
  h({ auth: ["admin"], status: 200 }, async () => {
    return adminService.alignSkillSync();
  }),
);

// GET /api/admin/skills/:name — full detail (SKILL.md body + tree)
app.get(
  "/skills/:name",
  h({ auth: ["admin"] }, async ({ params }) => {
    return adminService.getSystemSkillDetail(decodeURIComponent(params.name));
  }),
);

// GET /api/admin/skills/:name/file?path=… — read arbitrary file in skill
app.get(
  "/skills/:name/file",
  h({ auth: ["admin"], query: z.object({ path: z.string().min(1) }) }, async ({ params, validQuery }) => {
    const name = decodeURIComponent(params.name);
    const content = await adminService.readSystemSkillFile(name, validQuery.path);
    return { path: validQuery.path, content };
  }),
);

// POST /api/admin/skills/upload — multipart zip upload into the system scope.
// h() can't access formData, so we use requireAuth + requireRoles + raw c
// (same pattern as routes/upload.ts and routes/skills.ts upload).
app.post("/skills/upload", requireAuth, requireRoles(["admin"]), async (c) => {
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
});

// DELETE /api/admin/skills/:name — remove system skill (storage + cache)
app.delete(
  "/skills/:name",
  h({ auth: ["admin"] }, async ({ params }) => {
    await adminService.deleteSystemSkill(decodeURIComponent(params.name));
  }),
);

// PATCH /api/admin/skills/:name — publish / unpublish (global enable flag).
// Storage is untouched; only the system_skill_setting row flips.
app.patch(
  "/skills/:name",
  h({ auth: ["admin"], body: z.object({ enabled: z.boolean() }) }, async ({ params, body }) => {
    const name = decodeURIComponent(params.name);
    await adminService.toggleSystemSkillEnabled(name, body.enabled);
    return { name, enabled: body.enabled };
  }),
);

// PATCH /api/admin/skills/:name/cover — upload a cover image (multipart).
// h() can't read formData, so requireAuth + requireRoles + raw c (same pattern
// as the zip upload above).
app.patch("/skills/:name/cover", requireAuth, requireRoles(["admin"]), async (c) => {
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
});

// DELETE /api/admin/skills/:name/cover — clear the uploaded cover.
app.delete(
  "/skills/:name/cover",
  h({ auth: ["admin"] }, async ({ params }) => {
    await adminService.removeSystemSkillCover(decodeURIComponent(params.name));
  }),
);

// PATCH /api/admin/skills/:name/meta — edit presentational frontmatter
// (category / example prompts) and rewrite SKILL.md.
app.patch(
  "/skills/:name/meta",
  h({ auth: ["admin"], body: skillMetaPatchSchema }, async ({ params, body }) => {
    return adminService.updateSystemSkillMeta(decodeURIComponent(params.name), body);
  }),
);

// POST /api/admin/skills/refresh-cache — manual cache bust, e.g. after a
// CI-side publish to R2 that bypassed this admin UI.
app.post(
  "/skills/refresh-cache",
  h({ auth: ["admin"], status: 200 }, async () => {
    await adminService.refreshSystemSkillCache();
    return { ok: true };
  }),
);

// =========================================================================
// Queue Metrics
// =========================================================================

// GET /api/admin/queue-metrics
app.get(
  "/queue-metrics",
  h({ auth: ["admin"] }, async () => {
    const queues = getQueues();
    if (!queues) return { available: false, queues: [] };

    const metrics = await Promise.all(
      QUEUE_NAMES.map(async (name) => {
        const q = queues[name];
        const [counts, completed, failed] = await Promise.all([
          q.getJobCounts("active", "waiting", "delayed", "failed"),
          q.getCompletedCount(),
          q.getFailedCount(),
        ]);
        return {
          name,
          active: counts.active ?? 0,
          waiting: counts.waiting ?? 0,
          delayed: counts.delayed ?? 0,
          failed: counts.failed ?? 0,
          completedTotal: completed,
          failedTotal: failed,
        };
      }),
    );

    return { available: true, queues: metrics };
  }),
);

// =========================================================================
// Schedules — read-mostly oversight + emergency force-disable
// =========================================================================

// GET /api/admin/schedules — paginated cross-user list
app.get(
  "/schedules",
  h({ auth: ["admin"], query: adminSchedulesQuerySchema }, async ({ validQuery }) => {
    return adminService.listSchedules(validQuery);
  }),
);

// GET /api/admin/schedules/stats — totals + stuck/failing/continuation counts
app.get(
  "/schedules/stats",
  h({ auth: ["admin"] }, async () => {
    return adminService.getScheduleStats();
  }),
);

// GET /api/admin/schedules/runs-by-day?days=7 — per-day per-status fire counts
app.get(
  "/schedules/runs-by-day",
  h({ auth: ["admin"], query: adminRunsByDayQuerySchema }, async ({ validQuery }) => {
    return adminService.getRunsByDay(validQuery.days);
  }),
);

// POST /api/admin/schedules/:id/force-disable — emergency switch
app.post(
  "/schedules/:id/force-disable",
  h({ auth: ["admin"], body: adminForceDisableScheduleSchema }, async ({ params, body }) => {
    await adminService.forceDisableSchedule(params.id, body.reason);
    return { ok: true };
  }),
);

// =========================================================================
// Tasks — read-mostly oversight + emergency force-abort
// =========================================================================

// GET /api/admin/tasks — paginated cross-user list (metadata + token totals, no content)
app.get(
  "/tasks",
  h({ auth: ["admin"], query: adminTasksQuerySchema }, async ({ validQuery }) => {
    return adminService.listTasks(validQuery);
  }),
);

// GET /api/admin/tasks/stats — running / awaiting / failed(24h) / scheduled / token(24h) totals
app.get(
  "/tasks/stats",
  h({ auth: ["admin"] }, async () => {
    return adminService.getTaskStats();
  }),
);

// GET /api/admin/tasks/runs-by-day?days=7 — per-day created counts bucketed by status
app.get(
  "/tasks/runs-by-day",
  h({ auth: ["admin"], query: adminRunsByDayQuerySchema }, async ({ validQuery }) => {
    return adminService.getTasksByDay(validQuery.days);
  }),
);

// GET /api/admin/evaluations/overview?days=30&source=all — rule-based agent quality metrics
app.get(
  "/evaluations/overview",
  h({ auth: ["admin"], query: adminEvaluationQuerySchema }, async ({ validQuery }) => {
    return adminService.getEvaluationOverview(validQuery);
  }),
);

// GET /api/admin/evaluations/tasks?days=30&source=all&signal=unsuccessful — tasks behind a metric
app.get(
  "/evaluations/tasks",
  h({ auth: ["admin"], query: adminEvaluationTasksQuerySchema }, async ({ validQuery }) => {
    return adminService.listEvaluationTasks(validQuery);
  }),
);

// GET /api/admin/evaluations/tasks/by-version?days=30&source=all&configHash=abc123&modelSlug=... — tasks for a config version
app.get(
  "/evaluations/tasks/by-version",
  h({ auth: ["admin"], query: adminEvaluationVersionTasksQuerySchema }, async ({ validQuery }) => {
    return adminService.listTasksByVersion(validQuery);
  }),
);

// GET /api/admin/tasks/:id — base metadata + usage tiles + step/subagent counts (no content)
app.get(
  "/tasks/:id",
  h({ auth: ["admin"] }, async ({ params }) => {
    return adminService.getTaskDetail(params.id);
  }),
);

// GET /api/admin/tasks/:id/steps — lazy per-step telemetry (Steps tab)
app.get(
  "/tasks/:id/steps",
  h({ auth: ["admin"] }, async ({ params }) => {
    return adminService.getTaskSteps(params.id);
  }),
);

// GET /api/admin/tasks/:id/subagents — lazy subagent runs (Subagents tab)
app.get(
  "/tasks/:id/subagents",
  h({ auth: ["admin"] }, async ({ params }) => {
    return adminService.getTaskSubagents(params.id);
  }),
);

// GET /api/admin/tasks/:id/loadout — lazy system prompt + tool set (Loadout tab)
app.get(
  "/tasks/:id/loadout",
  h({ auth: ["admin"] }, async ({ params }) => {
    return adminService.getTaskLoadout(params.id);
  }),
);

// GET /api/admin/tasks/:id/context?step=N — lazy raw-vs-compacted assembly (Context tab).
// Read-only replay; optional step selects a compaction round (highlights what that round changed).
app.get(
  "/tasks/:id/context",
  h({ auth: ["admin"], query: adminTaskContextQuerySchema }, async ({ params, validQuery }) => {
    return adminService.getTaskContext(params.id, validQuery.step);
  }),
);

// POST /api/admin/tasks/:id/context/evaluate — LLM-as-judge on one part's compaction (Context tab),
// STREAMED as a structured object. Raw handler (not h()) so it can pipe the stream via
// toTextStreamResponse() for the client's useObject; auth mirrors h({ auth: ["admin"] }).
app.post("/tasks/:id/context/evaluate", requireAuth, requireRoles(["admin"]), async (c) => {
  const { partKey } = adminCompactionEvalRequestSchema.parse(await c.req.json());
  const result = await adminService.streamCompactionEval(c.req.param("id"), partKey);
  return result.toTextStreamResponse();
});

// POST /api/admin/tasks/:id/judge — on-demand LLM judge for a single finished task.
// Idempotent: returns the existing verdict if the task has already been judged.
app.post(
  "/tasks/:id/judge",
  h({ auth: ["admin"] }, async ({ params }) => {
    return judgeTaskById(params.id);
  }),
);

// POST /api/admin/tasks/:id/benchmark — set or clear the benchmark flag on a task.
app.post(
  "/tasks/:id/benchmark",
  h({ auth: ["admin"], body: adminSetTaskBenchmarkSchema }, async ({ params, body }) => {
    await adminService.setTaskBenchmark(params.id, body.benchmark);
    return { ok: true };
  }),
);

// POST /api/admin/tasks/judge-batch — fire-and-forget: enqueue judge eval for all unseen benchmark tasks.
app.post(
  "/tasks/judge-batch",
  h({ auth: ["admin"] }, async () => {
    return adminService.judgeTasksBatch();
  }),
);

// POST /api/admin/tasks/:id/force-abort — emergency stop for a runaway task.
// Service writes the durable verdict; here we additionally deliver the in-flight
// AbortSignal and notify the owner over WS, mirroring taskOrchestrator.abort.
app.post(
  "/tasks/:id/force-abort",
  h({ auth: ["admin"], body: adminForceAbortTaskSchema }, async ({ params, body }) => {
    const { ownerId } = await adminService.forceAbortTask(params.id, body.reason);
    if (ownerId) {
      abortManager.abort(params.id);
      wsHub.sendToUser(ownerId, { type: "task:event", taskId: params.id, kind: "aborted", finishReason: "abort" });
    }
    return { ok: true };
  }),
);

// =========================================================================
// Roles & Permissions (RBAC)
// =========================================================================

// ── permission catalog (groups → permissions) ──
// GET /api/admin/rbac/permission-groups
app.get(
  "/rbac/permission-groups",
  h({ auth: ["admin"] }, async () => {
    return rbacService.listPermissionGroups();
  }),
);

// POST /api/admin/rbac/permission-groups
app.post(
  "/rbac/permission-groups",
  h({ auth: ["admin"], body: newPermissionGroupSchema, status: 201 }, async ({ body }) => {
    return rbacService.createPermissionGroup(body);
  }),
);

// PATCH /api/admin/rbac/permission-groups/:id
app.patch(
  "/rbac/permission-groups/:id",
  h({ auth: ["admin"], body: permissionGroupUpdateSchema }, async ({ params, body }) => {
    await rbacService.updatePermissionGroup(params.id, body);
    return null;
  }),
);

// DELETE /api/admin/rbac/permission-groups/:id
app.delete(
  "/rbac/permission-groups/:id",
  h({ auth: ["admin"] }, async ({ params }) => {
    await rbacService.deletePermissionGroup(params.id);
    return null;
  }),
);

// POST /api/admin/rbac/permissions
app.post(
  "/rbac/permissions",
  h({ auth: ["admin"], body: newPermissionSchema, status: 201 }, async ({ body }) => {
    return rbacService.createPermission(body);
  }),
);

// PATCH /api/admin/rbac/permissions/:key — :key is the permission key, e.g. users:read
app.patch(
  "/rbac/permissions/:key",
  h({ auth: ["admin"], body: permissionUpdateSchema }, async ({ params, body }) => {
    await rbacService.updatePermission(params.key, body);
    return null;
  }),
);

// DELETE /api/admin/rbac/permissions/:key
app.delete(
  "/rbac/permissions/:key",
  h({ auth: ["admin"] }, async ({ params }) => {
    await rbacService.deletePermission(params.key);
    return null;
  }),
);

// ── roles ──
// GET /api/admin/rbac/roles
app.get(
  "/rbac/roles",
  h({ auth: ["admin"] }, async () => {
    return rbacService.listRoles();
  }),
);

// POST /api/admin/rbac/roles
app.post(
  "/rbac/roles",
  h({ auth: ["admin"], body: newRoleSchema, status: 201 }, async ({ body }) => {
    return rbacService.createRole(body);
  }),
);

// PATCH /api/admin/rbac/roles/:id
app.patch(
  "/rbac/roles/:id",
  h({ auth: ["admin"], body: roleUpdateSchema }, async ({ params, body }) => {
    await rbacService.updateRole(params.id, body);
    return null;
  }),
);

// DELETE /api/admin/rbac/roles/:id
app.delete(
  "/rbac/roles/:id",
  h({ auth: ["admin"] }, async ({ params }) => {
    await rbacService.deleteRole(params.id);
    return null;
  }),
);

// =========================================================================
// Global app settings (the deployment-wide defaults server-created tasks bind)
// =========================================================================

// GET /api/admin/settings
app.get(
  "/settings",
  h({ auth: ["admin"] }, async () => settingService.getSettings()),
);

// PATCH /api/admin/settings
app.patch(
  "/settings",
  h({ auth: ["admin"], body: updateAppSettingsSchema }, async ({ body }) => settingService.update(body)),
);

// =========================================================================
// Studio — agent authoring preview
// =========================================================================

// POST /api/admin/studio/:agentId/preview-chat
// Creates a DM conversation with the given agent so the admin can preview its
// behavior. Uses the chat execution path (not task), which applies the agent's
// DB-stored instructions, tools, and model at runtime.
app.post(
  "/studio/:agentId/preview-chat",
  h({ auth: ["admin"], status: 201 }, async ({ user, params }) => {
    const agent = await serverServices.agent.get(params.agentId);
    const chatService = createChatService(serverRepos.chat);
    const conversationId = await chatService.create(user.id, { type: "direct", agentId: agent.id });
    return { conversationId };
  }),
);

export default app;
