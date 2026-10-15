import { and, eq, inArray, or } from "drizzle-orm";

import type { McpToolPermission, McpTransportConfig } from "@aibuddy/common";
import type { McpRepository, RawResolvedServer } from "@aibuddy/core";
import { AppError } from "@aibuddy/core";

import type { Database } from "@/db";
import { mcpServer, mcpServerCredential, mcpServerTool, userMcpTool } from "@/db/schemas";
import { toMcpServer, toMcpServerTool, toMcpToolSetting } from "@/mappers/mcp-server-mapper";

function isCredentialAuthorized(authType: string, credentialContent: string, credentialUpdatedAt?: Date): boolean {
  if (!credentialContent || credentialContent === "{}" || credentialContent === "") return false;
  if (authType !== "oauth") return true;

  try {
    const tokens = JSON.parse(credentialContent) as Record<string, unknown>;
    if (!tokens.access_token) return false;
    const expiresIn = Number(tokens.expires_in);
    if (!expiresIn) return true;
    const obtainedAt = Number(tokens.obtained_at) || credentialUpdatedAt?.getTime() || 0;
    if (!obtainedAt) return true;
    return Date.now() < obtainedAt + expiresIn * 1000;
  } catch {
    return false;
  }
}

export function createMcpRepository(db: Database): McpRepository {
  async function listUserCredentials(userId: string) {
    return db.select().from(mcpServerCredential).where(eq(mcpServerCredential.userId, userId));
  }

  const getToolSettings: McpRepository["getToolSettings"] = async (userId, serverId) => {
    const rows = await db
      .select()
      .from(userMcpTool)
      .where(and(eq(userMcpTool.userId, userId), eq(userMcpTool.mcpServerId, serverId)));
    return rows.map(toMcpToolSetting);
  };

  return {
    async listServers(userId) {
      const [rows, credentials] = await Promise.all([
        db.query.mcpServer.findMany({
          where: or(
            and(
              eq(mcpServer.scope, "system"),
              or(
                eq(mcpServer.enabled, true),
                inArray(
                  mcpServer.id,
                  db
                    .select({ id: mcpServerCredential.mcpServerId })
                    .from(mcpServerCredential)
                    .where(eq(mcpServerCredential.userId, userId)),
                ),
              ),
            ),
            and(eq(mcpServer.scope, "user"), eq(mcpServer.userId, userId)),
          ),
          orderBy: (s, { asc }) => [asc(s.sortOrder), asc(s.name)],
        }),
        listUserCredentials(userId),
      ]);

      // Installed = a credential row exists (regardless of enabled). Enabled = the credential's per-user enabled flag.
      const credentialMap = new Map(
        credentials.map((c) => [c.mcpServerId, { content: c.credentials, updatedAt: c.updatedAt, enabled: c.enabled }]),
      );

      const system = [];
      const user = [];

      for (const row of rows) {
        if (row.scope === "system") {
          const cred = credentialMap.get(row.id);
          const installed = cred !== undefined;
          const enabled = cred?.enabled ?? false;
          const authorized =
            installed &&
            (row.authType === "none" || isCredentialAuthorized(row.authType, cred?.content ?? "", cred?.updatedAt));
          system.push(toMcpServer(row, { installed, authorized, enabled, includeTransport: installed }));
        } else {
          user.push(toMcpServer(row, { installed: true, authorized: true, includeTransport: true }));
        }
      }

      return { system, user };
    },

    async getServer(userId, id) {
      const row = await db.query.mcpServer.findFirst({
        where: and(eq(mcpServer.id, id), or(eq(mcpServer.scope, "system"), eq(mcpServer.userId, userId))),
      });
      if (!row) return null;

      if (row.scope === "user") {
        return toMcpServer(row, { installed: true, authorized: true, includeTransport: true });
      }

      const [credential] = await db
        .select()
        .from(mcpServerCredential)
        .where(and(eq(mcpServerCredential.userId, userId), eq(mcpServerCredential.mcpServerId, id)))
        .limit(1);

      const installed = Boolean(credential);
      const enabled = credential?.enabled ?? false;
      const authorized =
        installed &&
        (row.authType === "none" ||
          isCredentialAuthorized(row.authType, credential?.credentials ?? "", credential?.updatedAt));

      return toMcpServer(row, { installed, authorized, enabled, includeTransport: installed });
    },

    async addServer(userId, input) {
      const [row] = await db
        .insert(mcpServer)
        .values({
          name: input.name.trim(),
          displayName: input.displayName.trim(),
          description: input.description,
          icon: input.icon,
          transport: input.transport,
          scope: "user",
          userId,
        })
        .returning();

      return toMcpServer(row, { installed: true, authorized: true, includeTransport: true });
    },

    async updateServer(userId, id, updates) {
      const existing = await db.query.mcpServer.findFirst({
        where: and(eq(mcpServer.id, id), eq(mcpServer.userId, userId), eq(mcpServer.scope, "user")),
      });
      if (!existing) throw AppError.notFound("MCP server not found or no permission");

      const values: Record<string, unknown> = { updatedAt: new Date() };
      if (updates.name !== undefined) values.name = updates.name;
      if (updates.displayName !== undefined) values.displayName = updates.displayName;
      if (updates.description !== undefined) values.description = updates.description;
      if (updates.icon !== undefined) values.icon = updates.icon;
      if (updates.enabled !== undefined) values.enabled = updates.enabled;

      if (updates.transport !== undefined) {
        values.transport = updates.transport;
      } else if (updates.command !== undefined || updates.args !== undefined || updates.env !== undefined) {
        const currentTransport = existing.transport as Record<string, unknown>;
        values.transport = {
          ...currentTransport,
          ...(updates.command !== undefined && { command: updates.command }),
          ...(updates.args !== undefined && { args: updates.args }),
          ...(updates.env !== undefined && { env: updates.env }),
        };
      }

      const [updated] = await db.update(mcpServer).set(values).where(eq(mcpServer.id, id)).returning();
      return toMcpServer(updated, { installed: true, authorized: true, includeTransport: true });
    },

    async setServerEnabled(userId, id, enabled) {
      const server = await db.query.mcpServer.findFirst({
        where: and(eq(mcpServer.id, id), or(eq(mcpServer.scope, "system"), eq(mcpServer.userId, userId))),
      });
      if (!server) throw AppError.notFound("MCP server not found");

      if (server.scope === "user") {
        const [updated] = await db
          .update(mcpServer)
          .set({ enabled, updatedAt: new Date() })
          .where(and(eq(mcpServer.id, id), eq(mcpServer.userId, userId)))
          .returning();
        return toMcpServer(updated, { installed: true, authorized: true, includeTransport: true });
      }

      // System scope: flip the user's credential.enabled — non-destructive, credential row retained.
      const [credential] = await db
        .update(mcpServerCredential)
        .set({ enabled, updatedAt: new Date() })
        .where(and(eq(mcpServerCredential.userId, userId), eq(mcpServerCredential.mcpServerId, id)))
        .returning();
      if (!credential) throw AppError.validation("MCP server not installed");

      const authorized =
        server.authType === "none" ||
        isCredentialAuthorized(server.authType, credential.credentials ?? "", credential.updatedAt);
      return toMcpServer(server, { installed: true, authorized, enabled, includeTransport: true });
    },

    async removeServer(userId, id) {
      await db
        .delete(mcpServer)
        .where(and(eq(mcpServer.id, id), eq(mcpServer.userId, userId), eq(mcpServer.scope, "user")));
    },

    async installServer(userId, mcpServerId, credentials) {
      const server = await db.query.mcpServer.findFirst({
        where: and(eq(mcpServer.id, mcpServerId), eq(mcpServer.scope, "system")),
      });
      if (!server) throw AppError.notFound("System MCP server not found");

      const credentialValue = credentials ? JSON.stringify(credentials) : "{}";
      await db
        .insert(mcpServerCredential)
        .values({ userId, mcpServerId, credentials: credentialValue })
        .onConflictDoUpdate({
          target: [mcpServerCredential.userId, mcpServerCredential.mcpServerId],
          set: { credentials: credentialValue, enabled: true, updatedAt: new Date() },
        });

      const installed = true;
      const authorized = server.authType === "none" || (!!credentials && Object.keys(credentials).length > 0);
      return toMcpServer(server, { installed, authorized, includeTransport: true });
    },

    async saveCredential(userId, mcpServerId, credentials) {
      const credentialValue = JSON.stringify(credentials);
      await db
        .insert(mcpServerCredential)
        .values({ userId, mcpServerId, credentials: credentialValue })
        .onConflictDoUpdate({
          target: [mcpServerCredential.userId, mcpServerCredential.mcpServerId],
          set: { credentials: credentialValue, updatedAt: new Date() },
        });
    },

    async deleteCredential(userId, mcpServerId) {
      await db
        .delete(mcpServerCredential)
        .where(and(eq(mcpServerCredential.userId, userId), eq(mcpServerCredential.mcpServerId, mcpServerId)));
    },

    async updateCredentialContent(credentialId, content) {
      await db
        .update(mcpServerCredential)
        .set({ credentials: content, updatedAt: new Date() })
        .where(eq(mcpServerCredential.id, credentialId));
    },

    async resolveServerRaw(userId, serverId): Promise<RawResolvedServer> {
      const [server] = await db.select().from(mcpServer).where(eq(mcpServer.id, serverId)).limit(1);
      if (!server) throw AppError.notFound("MCP server not found");

      if (server.scope === "user") {
        if (server.userId !== userId) throw AppError.notFound("MCP server not found");
        return {
          id: server.id,
          name: server.name,
          displayName: server.displayName ?? server.name,
          scope: "user",
          transport: server.transport as McpTransportConfig,
          authType: server.authType ?? "none",
          credentialContent: null,
          credentialId: null,
          credentialUpdatedAt: null,
          embeddedCredentials: server.credentials ?? null,
        };
      }

      const [credential] = await db
        .select()
        .from(mcpServerCredential)
        .where(and(eq(mcpServerCredential.userId, userId), eq(mcpServerCredential.mcpServerId, serverId)))
        .limit(1);

      if (!credential) throw AppError.validation("MCP server not installed");

      return {
        id: server.id,
        name: server.name,
        displayName: server.displayName ?? server.name,
        icon: server.icon ?? undefined,
        scope: "system",
        transport: server.transport as McpTransportConfig,
        authType: server.authType ?? "none",
        credentialContent: credential.credentials ?? null,
        credentialId: credential.id,
        credentialUpdatedAt: credential.updatedAt ?? null,
        embeddedCredentials: null,
      };
    },

    async listServerTools(serverId) {
      const rows = await db.select().from(mcpServerTool).where(eq(mcpServerTool.mcpServerId, serverId));
      return rows.map(toMcpServerTool);
    },

    async syncTools(serverId, discovered) {
      const existing = await db.select().from(mcpServerTool).where(eq(mcpServerTool.mcpServerId, serverId));
      const existingMap = new Map(existing.map((r) => [r.name, r]));
      const discoveredMap = new Map(discovered.map((d) => [d.name, d]));
      const now = new Date();

      const toDelete = existing.filter((r) => !discoveredMap.has(r.name));
      if (toDelete.length > 0) {
        await Promise.all(toDelete.map((r) => db.delete(mcpServerTool).where(eq(mcpServerTool.id, r.id))));
      }

      for (const tool of discovered) {
        const existingRow = existingMap.get(tool.name);
        if (existingRow) {
          const changed =
            JSON.stringify(existingRow.inputSchema) !== JSON.stringify(tool.inputSchema) ||
            existingRow.description !== tool.description ||
            existingRow.category !== tool.category;
          if (changed) {
            await db
              .update(mcpServerTool)
              .set({
                description: tool.description,
                inputSchema: tool.inputSchema,
                category: tool.category,
                discoveredAt: now,
              })
              .where(eq(mcpServerTool.id, existingRow.id));
          }
        } else {
          await db.insert(mcpServerTool).values({
            mcpServerId: serverId,
            name: tool.name,
            description: tool.description,
            inputSchema: tool.inputSchema,
            category: tool.category,
            discoveredAt: now,
          });
        }
      }

      const rows = await db.select().from(mcpServerTool).where(eq(mcpServerTool.mcpServerId, serverId));
      return rows.map(toMcpServerTool);
    },

    getToolSettings,

    async updateToolSettings(userId, serverId, settings) {
      const now = new Date();
      await Promise.all(
        settings.map((s) =>
          db
            .insert(userMcpTool)
            .values({ userId, mcpServerId: serverId, toolName: s.toolName, permission: s.permission, updatedAt: now })
            .onConflictDoUpdate({
              target: [userMcpTool.userId, userMcpTool.mcpServerId, userMcpTool.toolName],
              set: { permission: s.permission, updatedAt: now },
            }),
        ),
      );

      return getToolSettings(userId, serverId);
    },

    async loadUserToolPermissions(userId, servers) {
      if (servers.length === 0) return new Map();

      const serverIds = servers.map((s) => s.id);
      const serverNameMap = new Map(servers.map((s) => [s.id, s.name]));

      const rows = await db.select().from(userMcpTool).where(eq(userMcpTool.userId, userId));

      const result = new Map<string, McpToolPermission>();
      for (const row of rows) {
        if (!serverIds.includes(row.mcpServerId)) continue;
        const serverName = serverNameMap.get(row.mcpServerId);
        if (!serverName) continue;
        result.set(`${serverName}_${row.toolName}`, row.permission as McpToolPermission);
      }
      return result;
    },
  };
}
