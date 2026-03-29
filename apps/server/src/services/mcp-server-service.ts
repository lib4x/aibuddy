import { and, eq, or } from "drizzle-orm";

import type { McpServer, McpTransportConfig, ResolvedMcpServer } from "@zapvol/common";

import { AppError } from "@/lib/app-error";
import { injectCredentials } from "@/lib/inject-credentials";
import { createLogger } from "@/lib/logger";
import type { Database } from "@/db";
import { mcpServer, mcpServerCredential } from "@/db/schema";
import { toMcpServer } from "@/mappers/mcp-server-mapper";

const log = createLogger("mcp-server-service");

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

      const credentialMap = new Map(credentials.filter((c) => c.enabled).map((c) => [c.mcpServerId, c.credentials]));

      const system: McpServer[] = [];
      const user: McpServer[] = [];

      for (const row of rows) {
        if (row.scope === "system") {
          const installed = credentialMap.has(row.id);
          const credentialContent = credentialMap.get(row.id);
          const authorized =
            installed &&
            (row.authType === "none" ||
              (!!credentialContent && credentialContent !== "{}" && credentialContent !== ""));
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

      const installed = !!credential?.enabled;
      const authorized =
        installed &&
        (row.authType === "none" ||
          (!!credential.credentials && credential.credentials !== "{}" && credential.credentials !== ""));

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

      // OAuth: pass tokens separately
      if (server.authType === "oauth") {
        return {
          id: server.id,
          source: "system",
          name: server.name,
          displayName: server.displayName ?? server.name,
          icon: server.icon ?? undefined,
          transport: server.transport as McpTransportConfig,
          oauthTokens: parsedCredentials as ResolvedMcpServer["oauthTokens"],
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
  };
}

export type McpServerService = ReturnType<typeof createMcpServerService>;
