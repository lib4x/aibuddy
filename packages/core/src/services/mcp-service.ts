import type {
  McpDiscoveredTool,
  McpServer,
  McpServerTool,
  McpToolPermission,
  McpToolSetting,
  McpTransportConfig,
  ResolvedMcpServer,
} from "@aibuddy/common";
import { AppError } from "@aibuddy/errors";
import { getLogger } from "@aibuddy/logger";

import type { OAuthTokenRefresher } from "../infra/oauth-token-refresher";
import type { McpRepository, McpServerListData, McpServerToolsData } from "../repositories/mcp-repository";

/** Credential injector — platform-specific (server has injectCredentials, desktop is no-op) */
export type CredentialInjector = (
  transport: McpTransportConfig,
  credentials: Record<string, string>,
) => McpTransportConfig;

function noOpInjector(transport: McpTransportConfig): McpTransportConfig {
  return transport;
}

const log = getLogger("mcp-service");

/**
 * Public contract of the MCP service — the stable surface both the server and
 * the desktop consume. Authored first; `createMcpService` must satisfy it.
 */
export interface McpService {
  // ── Server CRUD ──
  listServers(userId: string): Promise<McpServerListData>;
  getServer(userId: string, id: string): Promise<McpServer>;
  addServer(
    userId: string,
    input: { name: string; displayName: string; description?: string; icon?: string; transport: McpTransportConfig },
  ): Promise<McpServer>;
  updateServer(userId: string, id: string, updates: Record<string, unknown>): Promise<McpServer>;
  setServerEnabled(userId: string, id: string, enabled: boolean): Promise<McpServer>;
  removeServer(userId: string, id: string): Promise<void>;

  // ── Install / Credentials ──
  installServer(userId: string, mcpServerId: string, credentials?: Record<string, string>): Promise<McpServer>;
  saveCredential(userId: string, mcpServerId: string, credentials: Record<string, string>): Promise<void>;
  deleteCredential(userId: string, mcpServerId: string): Promise<void>;

  // ── Resolve (with OAuth refresh + credential injection) ──
  resolveServer(userId: string, serverId: string): Promise<ResolvedMcpServer>;

  // ── Tools ──
  listServerTools(serverId: string): Promise<McpServerTool[]>;
  syncTools(serverId: string, discovered: McpDiscoveredTool[]): Promise<McpServerTool[]>;

  // ── Tool settings ──
  getToolSettings(userId: string, serverId: string): Promise<McpToolSetting[]>;
  listServerToolsWithSettings(serverId: string, userId: string): Promise<McpServerToolsData>;
  updateToolSettings(
    userId: string,
    serverId: string,
    settings: { toolName: string; permission: McpToolPermission }[],
  ): Promise<McpToolSetting[]>;
  loadUserToolPermissions(
    userId: string,
    servers: { id: string; name: string }[],
  ): Promise<Map<string, McpToolPermission>>;
}

export function createMcpService(
  repo: McpRepository,
  oauthAdapter?: OAuthTokenRefresher,
  credentialInjector?: CredentialInjector,
): McpService {
  const oauth = oauthAdapter;
  const inject = credentialInjector ?? noOpInjector;

  return {
    // ── Server CRUD ──

    async listServers(userId: string): Promise<McpServerListData> {
      return repo.listServers(userId);
    },

    async getServer(userId: string, id: string): Promise<McpServer> {
      const server = await repo.getServer(userId, id);
      if (!server) throw AppError.notFound("MCP server not found");
      return server;
    },

    async addServer(
      userId: string,
      input: { name: string; displayName: string; description?: string; icon?: string; transport: McpTransportConfig },
    ): Promise<McpServer> {
      const result = await repo.addServer(userId, input);
      log.info("mcp.serverAdded", { serverId: result.id, name: input.name, userId });
      return result;
    },

    async updateServer(userId: string, id: string, updates: Record<string, unknown>): Promise<McpServer> {
      const server = await repo.getServer(userId, id);
      if (!server) throw AppError.notFound("MCP server not found");
      const result = await repo.updateServer(userId, id, updates);
      log.info("mcp.serverUpdated", { serverId: id, userId });
      return result;
    },

    async setServerEnabled(userId: string, id: string, enabled: boolean): Promise<McpServer> {
      const result = await repo.setServerEnabled(userId, id, enabled);
      log.info("mcp.serverEnabledChanged", { serverId: id, userId, enabled });
      return result;
    },

    async removeServer(userId: string, id: string): Promise<void> {
      await repo.removeServer(userId, id);
      log.info("mcp.serverRemoved", { serverId: id, userId });
    },

    // ── Install / Credentials ──

    async installServer(userId: string, mcpServerId: string, credentials?: Record<string, string>): Promise<McpServer> {
      const server = await repo.getServer(userId, mcpServerId);
      if (!server) throw AppError.notFound("MCP server not found");
      if (server.scope === "system" && server.published === false && !server.installed)
        throw AppError.validation("This connector is no longer available for installation");
      return repo.installServer(userId, mcpServerId, credentials);
    },

    async saveCredential(userId: string, mcpServerId: string, credentials: Record<string, string>): Promise<void> {
      const server = await repo.getServer(userId, mcpServerId);
      if (!server) throw AppError.notFound("MCP server not found");
      if (server.scope === "system" && server.published === false && !server.installed)
        throw AppError.validation("This connector is no longer available for installation");
      return repo.saveCredential(userId, mcpServerId, credentials);
    },

    async deleteCredential(userId: string, mcpServerId: string): Promise<void> {
      return repo.deleteCredential(userId, mcpServerId);
    },

    // ── Resolve (with OAuth refresh + credential injection) ──

    async resolveServer(userId: string, serverId: string): Promise<ResolvedMcpServer> {
      const raw = await repo.resolveServerRaw(userId, serverId);

      // User-scope: inject embedded credentials
      if (raw.scope === "user") {
        let transport = raw.transport;
        if (raw.embeddedCredentials) {
          try {
            transport = inject(transport, JSON.parse(raw.embeddedCredentials));
          } catch {
            /* ignore parse errors */
          }
        }
        return { id: raw.id, source: "user", name: raw.name, displayName: raw.displayName, transport };
      }

      // System-scope: no auth needed
      if (raw.authType === "none") {
        return {
          id: raw.id,
          source: "system",
          name: raw.name,
          displayName: raw.displayName,
          icon: raw.icon,
          transport: raw.transport,
        };
      }

      if (!raw.credentialContent) {
        throw AppError.validation("MCP server not installed");
      }

      let parsedCredentials: Record<string, string>;
      try {
        parsedCredentials = JSON.parse(raw.credentialContent);
      } catch {
        throw AppError.validation("Invalid credentials format");
      }

      // OAuth: refresh if expired
      if (raw.authType === "oauth" && oauth && raw.credentialId) {
        const { tokens, updated } = await oauth.refreshIfNeeded(
          raw.name,
          raw.credentialId,
          parsedCredentials,
          raw.credentialUpdatedAt ?? undefined,
        );
        if (updated) {
          await repo.updateCredentialContent(raw.credentialId, JSON.stringify(tokens));
        }
        return {
          id: raw.id,
          source: "system",
          name: raw.name,
          displayName: raw.displayName,
          icon: raw.icon,
          transport: raw.transport,
          oauthTokens: {
            access_token: tokens.access_token,
            refresh_token: tokens.refresh_token,
            token_type: tokens.token_type,
            expires_in: tokens.expires_in,
            obtained_at: tokens.obtained_at,
          },
        };
      }

      // API key / bearer / custom: inject into transport
      return {
        id: raw.id,
        source: "system",
        name: raw.name,
        displayName: raw.displayName,
        icon: raw.icon,
        transport: inject(raw.transport, parsedCredentials),
      };
    },

    // ── Tools ──

    async listServerTools(serverId: string): Promise<McpServerTool[]> {
      return repo.listServerTools(serverId);
    },

    async syncTools(serverId: string, discovered: McpDiscoveredTool[]): Promise<McpServerTool[]> {
      return repo.syncTools(serverId, discovered);
    },

    // ── Tool settings ──

    async getToolSettings(userId: string, serverId: string): Promise<McpToolSetting[]> {
      return repo.getToolSettings(userId, serverId);
    },

    async listServerToolsWithSettings(serverId: string, userId: string): Promise<McpServerToolsData> {
      const [tools, settings] = await Promise.all([
        repo.listServerTools(serverId),
        repo.getToolSettings(userId, serverId),
      ]);
      return { tools, settings };
    },

    async updateToolSettings(
      userId: string,
      serverId: string,
      settings: { toolName: string; permission: McpToolPermission }[],
    ): Promise<McpToolSetting[]> {
      return repo.updateToolSettings(userId, serverId, settings);
    },

    async loadUserToolPermissions(
      userId: string,
      servers: { id: string; name: string }[],
    ): Promise<Map<string, McpToolPermission>> {
      return repo.loadUserToolPermissions(userId, servers);
    },
  };
}
