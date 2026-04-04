import { and, eq, or } from "drizzle-orm";

import type {
  McpDiscoveredTool,
  McpServer,
  McpServerTool,
  McpToolPermission,
  McpToolSetting,
  McpTransportConfig,
  ResolvedMcpServer,
} from "@zapvol/common";

import { AppError } from "@/lib/app-error";
import { injectCredentials } from "@/lib/inject-credentials";
import { createLogger } from "@/lib/logger";
import { getMcpOAuthConfig } from "@/lib/mcp-oauth-config";
import type { Database } from "@/db";
import { mcpServer, mcpServerCredential, mcpServerTool, userMcpTool } from "@/db/schema";
import { toMcpServer, toMcpServerTool, toMcpToolSetting } from "@/mappers/mcp-server-mapper";

const log = createLogger("mcp-server-service");

/**
 * Check if OAuth access_token is expired (or about to expire) and refresh it.
 * Returns the (possibly refreshed) token set.
 *
 * We store `obtained_at` (epoch ms) alongside `expires_in` (seconds).
 * If those aren't present we optimistically try the existing token;
 * a 401 from the MCP server will surface to the caller.
 */
async function refreshOAuthTokenIfNeeded(
  db: Database,
  serverName: string,
  credentialId: string,
  tokens: Record<string, string>,
  credentialUpdatedAt?: Date,
): Promise<Record<string, string>> {
  if (!tokens.refresh_token) return tokens;

  const expiresIn = Number(tokens.expires_in);
  if (!expiresIn) return tokens; // no expiry info, can't determine

  // Use obtained_at if available, otherwise fall back to credential updated_at
  const obtainedAt = Number(tokens.obtained_at) || credentialUpdatedAt?.getTime() || 0;
  if (!obtainedAt) return tokens;

  const expiresAt = obtainedAt + expiresIn * 1000;
  const bufferMs = 60_000; // refresh 1 minute before expiry

  if (Date.now() < expiresAt - bufferMs) {
    return tokens; // still valid
  }

  // Token expired or about to expire — refresh
  const oauthConfig = getMcpOAuthConfig(serverName);
  if (!oauthConfig) {
    log.warn("oauth.no_config_for_refresh", { serverName });
    return tokens; // can't refresh without config, try anyway
  }

  log.info("oauth.refreshing_token", { serverName });

  const response = await fetch(oauthConfig.tokenUrl, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body: new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: tokens.refresh_token,
      client_id: oauthConfig.clientId,
      client_secret: oauthConfig.clientSecret,
    }),
  });

  if (!response.ok) {
    const body = await response.text();
    log.error("oauth.refresh_failed", { serverName, status: response.status, body });
    throw AppError.validation(`OAuth token refresh failed (${response.status}). Please re-authorize.`);
  }

  const newTokens = (await response.json()) as Record<string, unknown>;
  const refreshed: Record<string, string> = {
    ...tokens,
    access_token: String(newTokens.access_token),
    obtained_at: String(Date.now()),
  };
  if (newTokens.expires_in) refreshed.expires_in = String(newTokens.expires_in);
  if (newTokens.refresh_token) refreshed.refresh_token = String(newTokens.refresh_token);
  if (newTokens.token_type) refreshed.token_type = String(newTokens.token_type);

  // Persist refreshed tokens
  await db
    .update(mcpServerCredential)
    .set({ credentials: JSON.stringify(refreshed), updatedAt: new Date() })
    .where(eq(mcpServerCredential.id, credentialId));

  log.info("oauth.token_refreshed", { serverName });
  return refreshed;
}

/**
 * Check if a credential string represents a valid (non-expired) authorization.
 *
 * For OAuth tokens: checks obtained_at + expires_in.
 * For other auth types: checks that credentials are non-empty.
 */
function isCredentialAuthorized(authType: string, credentialContent: string, credentialUpdatedAt?: Date): boolean {
  if (!credentialContent || credentialContent === "{}" || credentialContent === "") return false;
  if (authType !== "oauth") return true;

  // OAuth: check token expiry
  try {
    const tokens = JSON.parse(credentialContent) as Record<string, unknown>;
    if (!tokens.access_token) return false;

    const expiresIn = Number(tokens.expires_in);
    if (!expiresIn) return true; // no expiry info → assume valid

    const obtainedAt = Number(tokens.obtained_at) || credentialUpdatedAt?.getTime() || 0;
    if (!obtainedAt) return true; // can't determine → assume valid

    const expiresAt = obtainedAt + expiresIn * 1000;
    return Date.now() < expiresAt;
  } catch {
    return false;
  }
}

export function createMcpServerService(db: Database) {
  /** Verify user ownership (user-scope only), throw NOT_FOUND if not */
  async function assertUserOwnership(userId: string, id: string) {
    const row = await db.query.mcpServer.findFirst({
      where: and(eq(mcpServer.id, id), eq(mcpServer.userId, userId), eq(mcpServer.scope, "user")),
    });
    if (!row) throw AppError.notFound("MCP server not found or no permission");
    return row;
  }

  /** Fetch all credential records for a user */
  async function listUserCredentials(userId: string) {
    return db.select().from(mcpServerCredential).where(eq(mcpServerCredential.userId, userId));
  }

  return {
    async list(userId: string): Promise<{ system: McpServer[]; user: McpServer[] }> {
      const [rows, credentials] = await Promise.all([
        db.query.mcpServer.findMany({
          where: or(
            and(eq(mcpServer.scope, "system"), eq(mcpServer.enabled, true)),
            and(eq(mcpServer.scope, "user"), eq(mcpServer.userId, userId)),
          ),
          orderBy: (s, { asc }) => asc(s.sortOrder),
        }),
        listUserCredentials(userId),
      ]);

      const credentialMap = new Map(
        credentials
          .filter((c) => c.enabled)
          .map((c) => [c.mcpServerId, { content: c.credentials, updatedAt: c.updatedAt }]),
      );

      const system: McpServer[] = [];
      const user: McpServer[] = [];

      for (const row of rows) {
        if (row.scope === "system") {
          const installed = credentialMap.has(row.id);
          const cred = credentialMap.get(row.id);
          const authorized =
            installed &&
            (row.authType === "none" || isCredentialAuthorized(row.authType, cred?.content ?? "", cred?.updatedAt));
          system.push(toMcpServer(row, { installed, authorized, includeTransport: installed }));
        } else {
          user.push(toMcpServer(row, { installed: true, authorized: true, includeTransport: true }));
        }
      }

      return { system, user };
    },

    async get(userId: string, id: string): Promise<McpServer> {
      const row = await db.query.mcpServer.findFirst({
        where: and(eq(mcpServer.id, id), or(eq(mcpServer.scope, "system"), eq(mcpServer.userId, userId))),
      });

      if (!row) throw AppError.notFound("MCP server not found");

      if (row.scope === "user") {
        return toMcpServer(row, { installed: true, authorized: true, includeTransport: true });
      }

      // System server — check credential status
      const [credential] = await db
        .select()
        .from(mcpServerCredential)
        .where(and(eq(mcpServerCredential.userId, userId), eq(mcpServerCredential.mcpServerId, id)))
        .limit(1);

      const installed = credential?.enabled;
      const authorized =
        installed &&
        (row.authType === "none" ||
          isCredentialAuthorized(row.authType, credential?.credentials ?? "", credential?.updatedAt));

      return toMcpServer(row, { installed, authorized, includeTransport: installed });
    },

    async create(
      userId: string,
      data: {
        name: string;
        description?: string;
        command: string;
        args?: string[];
        env?: Record<string, string>;
      },
    ): Promise<McpServer> {
      const [row] = await db
        .insert(mcpServer)
        .values({
          name: data.name.trim(),
          displayName: data.name.trim(),
          description: data.description ?? null,
          transport: {
            type: "stdio",
            command: data.command,
            args: data.args ?? [],
            env: data.env ?? {},
          },
          scope: "user",
          userId,
        })
        .returning();

      return toMcpServer(row, { installed: true, authorized: true, includeTransport: true });
    },

    async update(
      userId: string,
      id: string,
      data: {
        name?: string;
        description?: string;
        command?: string;
        args?: string[];
        env?: Record<string, string>;
        enabled?: boolean;
      },
    ): Promise<McpServer> {
      const existing = await assertUserOwnership(userId, id);

      const updates: Record<string, unknown> = { updatedAt: new Date() };
      if (data.name !== undefined) {
        updates.name = data.name;
        updates.displayName = data.name;
      }
      if (data.description !== undefined) updates.description = data.description;
      if (data.enabled !== undefined) updates.enabled = data.enabled;

      if (data.command !== undefined || data.args !== undefined || data.env !== undefined) {
        const currentTransport = existing.transport as Record<string, unknown>;
        updates.transport = {
          ...currentTransport,
          ...(data.command !== undefined && { command: data.command }),
          ...(data.args !== undefined && { args: data.args }),
          ...(data.env !== undefined && { env: data.env }),
        };
      }

      const [updated] = await db.update(mcpServer).set(updates).where(eq(mcpServer.id, id)).returning();

      return toMcpServer(updated, { installed: true, authorized: true, includeTransport: true });
    },

    async remove(userId: string, id: string): Promise<null> {
      await assertUserOwnership(userId, id);
      await db.delete(mcpServer).where(eq(mcpServer.id, id));
      return null;
    },

    async installServer(userId: string, mcpServerId: string, credentials?: Record<string, string>): Promise<McpServer> {
      // Verify server exists and is a system server
      const server = await db.query.mcpServer.findFirst({
        where: and(eq(mcpServer.id, mcpServerId), eq(mcpServer.scope, "system")),
      });
      if (!server) throw AppError.notFound("System MCP server not found");

      // Upsert credential record (empty JSON for authType="none")
      const credentialValue = credentials ? JSON.stringify(credentials) : "{}";
      await db
        .insert(mcpServerCredential)
        .values({ userId, mcpServerId, credentials: credentialValue })
        .onConflictDoUpdate({
          target: [mcpServerCredential.userId, mcpServerCredential.mcpServerId],
          set: { credentials: credentialValue, enabled: true, updatedAt: new Date() },
        });

      log.info("mcp.installed", { userId, mcpServerId, serverName: server.name });

      const installed = true;
      const authorized = server.authType === "none" || (!!credentials && Object.keys(credentials).length > 0);

      return toMcpServer(server, { installed, authorized, includeTransport: true });
    },

    async saveCredential(userId: string, mcpServerId: string, credentials: Record<string, string>): Promise<void> {
      // Verify server exists
      const server = await db.query.mcpServer.findFirst({
        where: eq(mcpServer.id, mcpServerId),
      });
      if (!server) throw AppError.notFound("MCP server not found");

      const credentialValue = JSON.stringify(credentials);
      await db
        .insert(mcpServerCredential)
        .values({ userId, mcpServerId, credentials: credentialValue })
        .onConflictDoUpdate({
          target: [mcpServerCredential.userId, mcpServerCredential.mcpServerId],
          set: { credentials: credentialValue, updatedAt: new Date() },
        });

      log.info("mcp.credential_saved", { userId, mcpServerId });
    },

    async deleteCredential(userId: string, mcpServerId: string): Promise<void> {
      await db
        .delete(mcpServerCredential)
        .where(and(eq(mcpServerCredential.userId, userId), eq(mcpServerCredential.mcpServerId, mcpServerId)));

      log.info("mcp.credential_deleted", { userId, mcpServerId });
    },

    async resolveServer(userId: string, serverId: string): Promise<ResolvedMcpServer> {
      const [server] = await db.select().from(mcpServer).where(eq(mcpServer.id, serverId)).limit(1);
      if (!server) throw AppError.notFound("MCP server not found");

      // User-scope server: use embedded credentials
      if (server.scope === "user") {
        if (server.userId !== userId) throw AppError.notFound("MCP server not found");
        let transport = server.transport as McpTransportConfig;
        if (server.credentials) {
          try {
            transport = injectCredentials(transport, JSON.parse(server.credentials));
          } catch {
            // ignore parse errors
          }
        }
        return {
          id: server.id,
          source: "user",
          name: server.name,
          displayName: server.displayName ?? server.name,
          transport,
        };
      }

      // System-scope server: need user's credential record
      const [credential] = await db
        .select()
        .from(mcpServerCredential)
        .where(and(eq(mcpServerCredential.userId, userId), eq(mcpServerCredential.mcpServerId, serverId)))
        .limit(1);

      if (!credential) throw AppError.validation("MCP server not installed");

      // No auth required
      if (server.authType === "none") {
        return {
          id: server.id,
          source: "system",
          name: server.name,
          displayName: server.displayName ?? server.name,
          icon: server.icon ?? undefined,
          transport: server.transport as McpTransportConfig,
        };
      }

      let parsedCredentials: Record<string, unknown>;
      try {
        parsedCredentials = JSON.parse(credential.credentials);
      } catch {
        throw AppError.validation("Invalid credentials format");
      }

      // OAuth: refresh if expired, then pass tokens
      if (server.authType === "oauth") {
        const tokens = parsedCredentials as Record<string, string>;
        const refreshed = await refreshOAuthTokenIfNeeded(db, server.name, credential.id, tokens, credential.updatedAt);
        return {
          id: server.id,
          source: "system",
          name: server.name,
          displayName: server.displayName ?? server.name,
          icon: server.icon ?? undefined,
          transport: server.transport as McpTransportConfig,
          oauthTokens: {
            access_token: refreshed.access_token,
            refresh_token: refreshed.refresh_token,
            token_type: refreshed.token_type,
            expires_in: refreshed.expires_in ? Number(refreshed.expires_in) : undefined,
            obtained_at: refreshed.obtained_at ? Number(refreshed.obtained_at) : undefined,
          },
        };
      }

      // API key / bearer / custom: inject into transport
      return {
        id: server.id,
        source: "system",
        name: server.name,
        displayName: server.displayName ?? server.name,
        icon: server.icon ?? undefined,
        transport: injectCredentials(
          server.transport as McpTransportConfig,
          parsedCredentials as Record<string, string>,
        ),
      };
    },

    // ========================================================================
    // Tool sync (discover → persist)
    // ========================================================================

    /**
     * Sync discovered tools into mcp_server_tool.
     * Diff-based: insert new, update changed, delete removed.
     */
    async syncTools(serverId: string, discovered: McpDiscoveredTool[]): Promise<McpServerTool[]> {
      const existing = await db.select().from(mcpServerTool).where(eq(mcpServerTool.mcpServerId, serverId));

      const existingMap = new Map(existing.map((r) => [r.name, r]));
      const discoveredMap = new Map(discovered.map((d) => [d.name, d]));
      const now = new Date();

      // Delete tools no longer present
      const toDelete = existing.filter((r) => !discoveredMap.has(r.name));
      if (toDelete.length > 0) {
        await Promise.all(toDelete.map((r) => db.delete(mcpServerTool).where(eq(mcpServerTool.id, r.id))));
      }

      // Upsert tools
      for (const tool of discovered) {
        const existingRow = existingMap.get(tool.name);
        if (existingRow) {
          // Update if description, schema, or category changed
          const schemaChanged = JSON.stringify(existingRow.inputSchema) !== JSON.stringify(tool.inputSchema);
          const descChanged = existingRow.description !== tool.description;
          const categoryChanged = existingRow.category !== tool.category;
          if (schemaChanged || descChanged || categoryChanged) {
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

      // Return fresh list
      const rows = await db.select().from(mcpServerTool).where(eq(mcpServerTool.mcpServerId, serverId));
      log.info("mcp.tools_synced", { serverId, count: rows.length });
      return rows.map(toMcpServerTool);
    },

    // ========================================================================
    // Tool listing (from DB)
    // ========================================================================

    async listTools(serverId: string): Promise<McpServerTool[]> {
      const rows = await db.select().from(mcpServerTool).where(eq(mcpServerTool.mcpServerId, serverId));
      return rows.map(toMcpServerTool);
    },

    // ========================================================================
    // User tool settings
    // ========================================================================

    async getToolSettings(userId: string, serverId: string): Promise<McpToolSetting[]> {
      const rows = await db
        .select()
        .from(userMcpTool)
        .where(and(eq(userMcpTool.userId, userId), eq(userMcpTool.mcpServerId, serverId)));
      return rows.map(toMcpToolSetting);
    },

    async updateToolSettings(
      userId: string,
      serverId: string,
      settings: { toolName: string; permission: McpToolPermission }[],
    ): Promise<McpToolSetting[]> {
      const now = new Date();
      await Promise.all(
        settings.map((s) =>
          db
            .insert(userMcpTool)
            .values({
              userId,
              mcpServerId: serverId,
              toolName: s.toolName,
              permission: s.permission,
              updatedAt: now,
            })
            .onConflictDoUpdate({
              target: [userMcpTool.userId, userMcpTool.mcpServerId, userMcpTool.toolName],
              set: { permission: s.permission, updatedAt: now },
            }),
        ),
      );

      log.info("mcp.tool_settings_updated", { userId, serverId, count: settings.length });
      return this.getToolSettings(userId, serverId);
    },

    /**
     * Load all tool settings for a user across multiple servers.
     * Returns Map<qualifiedToolName, permission> where qualifiedToolName = "mcp_{serverName}_{toolName}".
     */
    async loadUserToolPermissions(
      userId: string,
      servers: { id: string; name: string }[],
    ): Promise<Map<string, McpToolPermission>> {
      if (servers.length === 0) return new Map();

      const serverIds = servers.map((s) => s.id);
      const serverNameMap = new Map(servers.map((s) => [s.id, s.name]));

      const rows = await db
        .select()
        .from(userMcpTool)
        .where(and(eq(userMcpTool.userId, userId)));

      const result = new Map<string, McpToolPermission>();
      for (const row of rows) {
        if (!serverIds.includes(row.mcpServerId)) continue;
        const serverName = serverNameMap.get(row.mcpServerId);
        if (!serverName) continue;
        const qualifiedName = `mcp_${serverName}_${row.toolName}`;
        result.set(qualifiedName, row.permission as McpToolPermission);
      }
      return result;
    },
  };
}

export type McpServerService = ReturnType<typeof createMcpServerService>;
