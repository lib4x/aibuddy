import { Hono } from "hono";

import type { McpTransportConfig } from "@zapvol/common";
import {
  batchUpdateToolSettingsSchema,
  createMcpServerSchema,
  deleteMcpCredentialSchema,
  installMcpServerSchema,
  saveMcpCredentialSchema,
  updateMcpServerSchema,
} from "@zapvol/common";

import { AppError } from "@/lib/app-error";
import { h } from "@/lib/h";
import { mcpClientManager } from "@/lib/mcp-client-manager";
import type { AppEnv } from "@/lib/types";
import { db } from "@/db";
import { createMcpServerService } from "@/services/mcp-server-service";

const app = new Hono<AppEnv>();
const mcpServerService = createMcpServerService(db);

// GET /api/mcp-servers
app.get(
  "/",
  h({ auth: true }, async ({ user }) => {
    return mcpServerService.list(user.id);
  }),
);

// POST /api/mcp-servers
app.post(
  "/",
  h({ auth: true, body: createMcpServerSchema, status: 201 }, async ({ user, body }) => {
    return mcpServerService.create(user.id, body);
  }),
);

// ── Fixed paths BEFORE /:id ──

// POST /api/mcp-servers/install
app.post(
  "/install",
  h({ auth: true, body: installMcpServerSchema }, async ({ user, body }) => {
    const server = await mcpServerService.installServer(user.id, body.mcpServerId, body.credentials);
    // Async tool sync — non-blocking, don't fail the install if discovery fails
    void mcpServerService
      .resolveServer(user.id, body.mcpServerId)
      .then((resolved) => mcpClientManager.discoverTools(resolved))
      .then(({ tools }) => mcpServerService.syncTools(body.mcpServerId, tools))
      .catch(() => {});
    return server;
  }),
);

// POST /api/mcp-servers/discover — test connection to a transport config
// Uses raw Hono handler because h() doesn't expose body without schema
app.post("/discover", async (c) => {
  const body = await c.req.json();
  const transport = body.transport as McpTransportConfig;
  try {
    const result = await mcpClientManager.testConnection(transport);
    return c.json({ success: true, data: result });
  } catch (error) {
    return c.json({ success: false, message: error instanceof Error ? error.message : "Connection failed" }, 500);
  }
});

// PUT /api/mcp-servers/credentials
app.put(
  "/credentials",
  h({ auth: true, body: saveMcpCredentialSchema }, async ({ user, body }) => {
    await mcpServerService.saveCredential(user.id, body.mcpServerId, body.credentials);
    return { saved: true };
  }),
);

// DELETE /api/mcp-servers/credentials
app.delete(
  "/credentials",
  h({ auth: true, body: deleteMcpCredentialSchema }, async ({ user, body }) => {
    await mcpServerService.deleteCredential(user.id, body.mcpServerId);
    return null;
  }),
);

// ── Parameterized paths ──

// GET /api/mcp-servers/:id
app.get(
  "/:id",
  h({ auth: true }, async ({ user, params }) => {
    return mcpServerService.get(user.id, params.id);
  }),
);

// PATCH /api/mcp-servers/:id
app.patch(
  "/:id",
  h({ auth: true, body: updateMcpServerSchema }, async ({ user, params, body }) => {
    return mcpServerService.update(user.id, params.id, body);
  }),
);

// DELETE /api/mcp-servers/:id
app.delete(
  "/:id",
  h({ auth: true }, async ({ user, params }) => {
    return mcpServerService.remove(user.id, params.id);
  }),
);

// GET /api/mcp-servers/:id/tools — list tools from DB
app.get(
  "/:id/tools",
  h({ auth: true }, async ({ user, params }) => {
    const tools = await mcpServerService.listTools(params.id);
    const settings = await mcpServerService.getToolSettings(user.id, params.id);
    return { tools, settings };
  }),
);

// POST /api/mcp-servers/:id/tools/refresh — discover + sync tools from live server
app.post(
  "/:id/tools/refresh",
  h({ auth: true }, async ({ user, params }) => {
    const resolved = await mcpServerService.resolveServer(user.id, params.id);
    let discovered;
    try {
      ({ tools: discovered } = await mcpClientManager.discoverTools(resolved));
    } catch (error) {
      const msg = error instanceof Error ? error.message : "Failed to connect to MCP server";
      // Detect auth failures → tell frontend to re-authorize
      if (msg.includes("401") || msg.includes("invalid_token") || msg.includes("unauthorized")) {
        throw new AppError("MCP_AUTH_EXPIRED", "Authorization expired. Please re-authorize.", 401);
      }
      throw new AppError("MCP_DISCOVER_FAILED", `Tool discovery failed: ${msg}`, 502);
    }
    const tools = await mcpServerService.syncTools(params.id, discovered);
    const settings = await mcpServerService.getToolSettings(user.id, params.id);
    return { tools, settings };
  }),
);

// PUT /api/mcp-servers/:id/tools/settings — update per-user tool permissions
app.put(
  "/:id/tools/settings",
  h({ auth: true, body: batchUpdateToolSettingsSchema }, async ({ user, params, body }) => {
    return mcpServerService.updateToolSettings(user.id, params.id, body.settings);
  }),
);

export default app;
