import { eq } from "drizzle-orm";

import type { McpServer, McpServerTool, McpToolPermission, McpToolSetting, McpTransportConfig } from "@aibuddy/common";
import type { McpRepository } from "@aibuddy/core";

import type { DesktopDatabase } from "../db";
import { mcpServer, mcpServerTool, mcpToolSetting } from "../db/schemas";

function toMcpServer(row: typeof mcpServer.$inferSelect): McpServer {
  return {
    id: row.id,
    name: row.name,
    displayName: row.displayName,
    description: row.description,
    icon: row.icon,
    author: null,
    transportType: row.transportType as McpTransportConfig["type"],
    transport: row.transport ? JSON.parse(row.transport) : undefined,
    scope: row.scope as "system" | "user",
    projectId: null,
    minTier: "free",
    authType: "none",
    authSchema: null,
    installed: true,
    authorized: true,
    enabled: row.enabled === 1,
    sortOrder: row.sortOrder,
    createdAt: row.createdAt,
  };
}

function toServerTool(row: typeof mcpServerTool.$inferSelect): McpServerTool {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    inputSchema: row.inputSchema ? JSON.parse(row.inputSchema) : null,
    category: row.category as McpServerTool["category"],
    discoveredAt: row.discoveredAt,
  };
}

function toToolSetting(row: typeof mcpToolSetting.$inferSelect): McpToolSetting {
  return { toolName: row.toolName, permission: row.permission as McpToolSetting["permission"] };
}

export function createMcpRepository(db: DesktopDatabase): McpRepository {
  return {
    // ── Server CRUD ──

    async listServers() {
      const rows = db.select().from(mcpServer).orderBy(mcpServer.sortOrder).all();
      const servers = rows.map(toMcpServer);
      return { system: servers.filter((s) => s.scope === "system"), user: servers.filter((s) => s.scope === "user") };
    },

    async getServer(_userId, id) {
      const row = db.select().from(mcpServer).where(eq(mcpServer.id, id)).get();
      if (!row) return null;
      return toMcpServer(row);
    },

    async addServer(_userId, input) {
      const now = Date.now();
      const id = crypto.randomUUID();

      db.insert(mcpServer)
        .values({
          id,
          name: input.name,
          displayName: input.displayName,
          description: input.description ?? null,
          icon: input.icon ?? null,
          transportType: input.transport.type,
          transport: JSON.stringify(input.transport),
          scope: "user",
          enabled: 1,
          sortOrder: 0,
          createdAt: now,
          updatedAt: now,
        })
        .run();

      return toMcpServer(db.select().from(mcpServer).where(eq(mcpServer.id, id)).get()!);
    },

    async updateServer(_userId, id, updates) {
      const now = Date.now();
      const values: Record<string, unknown> = { updatedAt: now };

      if (updates.displayName !== undefined) values.displayName = updates.displayName;
      if (updates.description !== undefined) values.description = updates.description;
      if (updates.icon !== undefined) values.icon = updates.icon;
      if (updates.transport !== undefined) {
        values.transport = JSON.stringify(updates.transport);
        values.transportType = updates.transport.type;
      }

      db.update(mcpServer)
        .set(values as typeof mcpServer.$inferInsert)
        .where(eq(mcpServer.id, id))
        .run();

      return toMcpServer(db.select().from(mcpServer).where(eq(mcpServer.id, id)).get()!);
    },

    async setServerEnabled(_userId, id, enabled) {
      db.update(mcpServer)
        .set({ enabled: enabled ? 1 : 0, updatedAt: Date.now() })
        .where(eq(mcpServer.id, id))
        .run();

      const row = db.select().from(mcpServer).where(eq(mcpServer.id, id)).get();
      if (!row) throw new Error(`MCP server not found: ${id}`);
      return toMcpServer(row);
    },

    async removeServer(_userId, id) {
      db.delete(mcpToolSetting).where(eq(mcpToolSetting.serverId, id)).run();
      db.delete(mcpServerTool).where(eq(mcpServerTool.serverId, id)).run();
      db.delete(mcpServer).where(eq(mcpServer.id, id)).run();
    },

    // ── Install / Credentials (stubs for desktop) ──

    async installServer(_userId, mcpServerId) {
      const row = db.select().from(mcpServer).where(eq(mcpServer.id, mcpServerId)).get();
      if (!row) throw new Error(`MCP server not found: ${mcpServerId}`);
      return toMcpServer(row);
    },

    async saveCredential() {
      // Desktop: credentials stored as env vars in transport config
    },

    async deleteCredential() {
      // Desktop: no separate credential storage
    },

    async updateCredentialContent() {
      // Desktop: no separate credential storage
    },

    // ── Resolve ──

    async resolveServerRaw(_userId, serverId) {
      const row = db.select().from(mcpServer).where(eq(mcpServer.id, serverId)).get();
      if (!row) throw new Error(`MCP server not found: ${serverId}`);
      const transport = row.transport ? JSON.parse(row.transport) : undefined;
      return {
        id: row.id,
        name: row.name,
        displayName: row.displayName,
        icon: row.icon ?? undefined,
        scope: row.scope as "system" | "user",
        transport,
        authType: "none",
        credentialContent: null,
        credentialId: null,
        credentialUpdatedAt: null,
        embeddedCredentials: null,
      };
    },

    // ── Tools ──

    async listServerTools(serverId) {
      return db.select().from(mcpServerTool).where(eq(mcpServerTool.serverId, serverId)).all().map(toServerTool);
    },

    async syncTools(serverId, discovered) {
      // Desktop: simple replace strategy
      db.delete(mcpServerTool).where(eq(mcpServerTool.serverId, serverId)).run();
      const now = Date.now();

      for (const tool of discovered) {
        db.insert(mcpServerTool)
          .values({
            id: crypto.randomUUID(),
            serverId,
            name: tool.name,
            description: tool.description,
            inputSchema: tool.inputSchema ? JSON.stringify(tool.inputSchema) : null,
            category: tool.category,
            discoveredAt: now,
          })
          .run();
      }

      return db.select().from(mcpServerTool).where(eq(mcpServerTool.serverId, serverId)).all().map(toServerTool);
    },

    // ── Tool settings ──

    async getToolSettings(_userId, serverId) {
      return db.select().from(mcpToolSetting).where(eq(mcpToolSetting.serverId, serverId)).all().map(toToolSetting);
    },

    async updateToolSettings(_userId, serverId, settings) {
      const now = Date.now();
      const results: McpToolSetting[] = [];

      for (const s of settings) {
        const existing = db
          .select()
          .from(mcpToolSetting)
          .where(eq(mcpToolSetting.serverId, serverId))
          .all()
          .find((r) => r.toolName === s.toolName);

        if (existing) {
          db.update(mcpToolSetting)
            .set({ permission: s.permission, updatedAt: now } as typeof mcpToolSetting.$inferInsert)
            .where(eq(mcpToolSetting.id, existing.id))
            .run();
        } else {
          db.insert(mcpToolSetting)
            .values({
              id: crypto.randomUUID(),
              serverId,
              toolName: s.toolName,
              permission: s.permission,
              createdAt: now,
              updatedAt: now,
            })
            .run();
        }

        results.push({ toolName: s.toolName, permission: s.permission as McpToolSetting["permission"] });
      }

      return results;
    },

    async loadUserToolPermissions(_userId, servers) {
      if (servers.length === 0) return new Map();

      const result = new Map<string, McpToolPermission>();
      for (const s of servers) {
        const rows = db.select().from(mcpToolSetting).where(eq(mcpToolSetting.serverId, s.id)).all();
        for (const row of rows) {
          result.set(`${s.name}_${row.toolName}`, row.permission as McpToolPermission);
        }
      }
      return result;
    },
  };
}
