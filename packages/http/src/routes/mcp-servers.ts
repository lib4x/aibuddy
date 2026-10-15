import { Hono } from "hono";

import type { McpDiscoveredTool, McpTransportConfig, ResolvedMcpServer } from "@aibuddy/common";
import {
  batchUpdateToolSettingsSchema,
  createMcpServerSchema,
  deleteMcpCredentialSchema,
  installMcpServerSchema,
  saveMcpCredentialSchema,
  setMcpServerEnabledSchema,
  updateMcpServerSchema,
} from "@aibuddy/common";
import { AppError, type McpService } from "@aibuddy/core";

import type { H } from "../h";
import type { AppEnv } from "../types";

/**
 * Minimal structural view of the server's MCP client manager — only the two
 * live-connection methods this route needs. Injected so the package stays free
 * of the `@ai-sdk/mcp` transport machinery (which lives in the app).
 */
export interface McpClientBridge {
  discoverTools(server: ResolvedMcpServer): Promise<{ tools: McpDiscoveredTool[] }>;
  testConnection(transport: McpTransportConfig): Promise<{ tools: string[] }>;
}

export interface McpServersRouteDeps {
  h: H;
  service: McpService;
  mcpClient: McpClientBridge;
}

export function createMcpServersRoute({ h, service, mcpClient }: McpServersRouteDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  // GET /api/mcp-servers
  app.get(
    "/",
    h({ auth: true }, async ({ user }) => {
      return service.listServers(user.id);
    }),
  );

  // POST /api/mcp-servers
  app.post(
    "/",
    h({ auth: true, body: createMcpServerSchema, status: 201 }, async ({ user, body }) => {
      return service.addServer(user.id, {
        name: body.name,
        displayName: body.displayName ?? body.name,
        description: body.description,
        icon: body.icon,
        transport: body.transport ?? {
          type: "stdio",
          command: body.command!,
          args: body.args ?? [],
          env: body.env ?? {},
        },
      });
    }),
  );

  // ── Fixed paths BEFORE /:id ──

  // POST /api/mcp-servers/install
  app.post(
    "/install",
    h({ auth: true, body: installMcpServerSchema }, async ({ user, body }) => {
      const server = await service.installServer(user.id, body.mcpServerId, body.credentials);
      // Async tool sync — non-blocking, don't fail the install if discovery fails
      void service
        .resolveServer(user.id, body.mcpServerId)
        .then((resolved) => mcpClient.discoverTools(resolved))
        .then(({ tools }) => service.syncTools(body.mcpServerId, tools))
        .catch(() => {});
      return server;
    }),
  );

  // POST /api/mcp-servers/discover — test connection to a transport config
  app.post("/discover", async (c) => {
    const body = await c.req.json();
    const transport = body.transport as McpTransportConfig;
    try {
      const result = await mcpClient.testConnection(transport);
      return c.json({ success: true, data: result });
    } catch (error) {
      return c.json({ success: false, message: error instanceof Error ? error.message : "Connection failed" }, 500);
    }
  });

  // PUT /api/mcp-servers/credentials
  app.put(
    "/credentials",
    h({ auth: true, body: saveMcpCredentialSchema }, async ({ user, body }) => {
      await service.saveCredential(user.id, body.mcpServerId, body.credentials);
      return { saved: true };
    }),
  );

  // DELETE /api/mcp-servers/credentials
  app.delete(
    "/credentials",
    h({ auth: true, query: deleteMcpCredentialSchema }, async ({ user, query }) => {
      await service.deleteCredential(user.id, query.mcpServerId);
      return null;
    }),
  );

  // ── Parameterized paths ──

  // GET /api/mcp-servers/:id
  app.get(
    "/:id",
    h({ auth: true }, async ({ user, params }) => {
      return service.getServer(user.id, params.id);
    }),
  );

  // PATCH /api/mcp-servers/:id
  app.patch(
    "/:id",
    h({ auth: true, body: updateMcpServerSchema }, async ({ user, params, body }) => {
      return service.updateServer(user.id, params.id, body);
    }),
  );

  // PATCH /api/mcp-servers/:id/enabled — toggle per-user enabled state (non-destructive)
  app.patch(
    "/:id/enabled",
    h({ auth: true, body: setMcpServerEnabledSchema }, async ({ user, params, body }) => {
      return service.setServerEnabled(user.id, params.id, body.enabled);
    }),
  );

  // DELETE /api/mcp-servers/:id
  app.delete(
    "/:id",
    h({ auth: true }, async ({ user, params }) => {
      return service.removeServer(user.id, params.id);
    }),
  );

  // GET /api/mcp-servers/:id/tools — list tools from DB
  app.get(
    "/:id/tools",
    h({ auth: true }, async ({ user, params }) => {
      return service.listServerToolsWithSettings(params.id, user.id);
    }),
  );

  // POST /api/mcp-servers/:id/tools/refresh — discover + sync tools from live server
  app.post(
    "/:id/tools/refresh",
    h({ auth: true }, async ({ user, params }) => {
      const resolved = await service.resolveServer(user.id, params.id);
      let discovered;
      try {
        ({ tools: discovered } = await mcpClient.discoverTools(resolved));
      } catch (error) {
        const msg = error instanceof Error ? error.message : "Failed to connect to MCP server";
        if (msg.includes("401") || msg.includes("invalid_token") || msg.includes("unauthorized")) {
          throw new AppError("MCP_AUTH_EXPIRED", "Authorization expired. Please re-authorize.", 401);
        }
        throw new AppError("MCP_DISCOVER_FAILED", `Tool discovery failed: ${msg}`, 502);
      }
      const tools = await service.syncTools(params.id, discovered);
      const settings = await service.getToolSettings(user.id, params.id);
      return { tools, settings };
    }),
  );

  // PUT /api/mcp-servers/:id/tools/settings — update per-user tool permissions
  app.put(
    "/:id/tools/settings",
    h({ auth: true, body: batchUpdateToolSettingsSchema }, async ({ user, params, body }) => {
      return service.updateToolSettings(user.id, params.id, body.settings);
    }),
  );

  return app;
}
