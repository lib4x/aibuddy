import { Hono } from "hono";

import {
  adminAdjustCreditsSchema,
  adminCreateInvitationCodesSchema,
  adminCreateMcpServerSchema,
  adminCreateModelSchema,
  adminModelLookupQuerySchema,
  adminSetSubscriptionSchema,
  adminUpdateInvitationCodeSchema,
  adminUpdateMcpServerSchema,
  adminUpdateModelSchema,
  adminUpdateTierConfigSchema,
  adminUpdateUserSchema,
  adminUsersQuerySchema,
} from "@zapvol/common";

import { h } from "@/lib/h";
import { getQueues, QUEUE_NAMES } from "@/lib/queues";
import type { AppEnv } from "@/lib/types";
import { db } from "@/db";
import { createAdminService } from "@/services/admin";

const app = new Hono<AppEnv>();
const adminService = createAdminService(db);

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

// PATCH /api/admin/users/:id
app.patch(
  "/users/:id",
  h({ auth: ["admin"], body: adminUpdateUserSchema }, async ({ params, body }) => {
    return adminService.updateUser(params.id, body);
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

export default app;
