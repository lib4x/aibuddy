/**
 * MCP Tool Provider — abstracts MCP server connection lifecycle.
 *
 * Server: connects via mcpClientManager, discovers tools, filters by permission
 * Desktop: no-op initially, future local MCP support
 */

import type { ToolSet } from "ai";

import type { ResolvedMcpServer } from "@aibuddy/common";
import { getLogger } from "@aibuddy/logger";

import type { McpService } from "../services/mcp-service";
import type { McpClientManager } from "./mcp-client-manager";

const log = getLogger("mcp-tool-provider");

export interface McpToolProvider {
  /** Connect to authorized MCP servers and return filtered tools */
  connectAndGetTools(userId: string, taskId: string): Promise<ToolSet | undefined>;
  /** Connected MCP server names for a task — lets tool-discovery attribute each namespaced tool to
   *  its server (for the per-server defer rule). Empty when no MCP servers are connected. */
  getServerNames(taskId: string): Promise<string[]>;
  /** Disconnect MCP servers for a task */
  disconnect(taskId: string): Promise<void>;
}

/** No-op provider for platforms without MCP support (tests, minimal hosts). */
export function createNoOpMcpToolProvider(): McpToolProvider {
  return {
    async connectAndGetTools() {
      return undefined;
    },
    async getServerNames() {
      return [];
    },
    async disconnect() {},
  };
}

/**
 * Real MCP tool provider — shared by server and desktop. Selects the caller's
 * authorized servers, resolves them (OAuth refresh / credential injection is
 * handled inside `mcpService` when its optional adapters are present), connects
 * via the injected `clientManager`, and returns tools filtered by the user's
 * per-tool permissions (`"never"` excluded). Host difference is only the
 * `clientManager` instance + the `mcpService`'s storage — the logic is identical.
 */
export function createMcpToolProvider(mcpService: McpService, clientManager: McpClientManager): McpToolProvider {
  return {
    async connectAndGetTools(userId, taskId) {
      try {
        const mcpList = await mcpService.listServers(userId);
        // system: must be installed + enabled + authorized (credentials present & unexpired).
        // user: must be enabled. A disabled server is skipped, not connected — credentials retained.
        const authorizedServers = [
          ...mcpList.system.filter((s) => s.installed && s.enabled && s.authorized),
          ...mcpList.user.filter((s) => s.enabled),
        ];
        if (authorizedServers.length === 0) return undefined;

        const resolvedServers = await Promise.all(
          authorizedServers.map((s) => mcpService.resolveServer(userId, s.id).catch(() => null)),
        );
        const validServers = resolvedServers.filter((s): s is ResolvedMcpServer => s !== null);
        if (validServers.length === 0) return undefined;

        await clientManager.connect(taskId, validServers);
        const allTools = await clientManager.getTools(taskId);

        const permissions = await mcpService.loadUserToolPermissions(
          userId,
          validServers.map((s) => ({ id: s.id, name: s.name })),
        );

        const filtered: ToolSet = {};
        for (const [qualifiedName, tool] of Object.entries(allTools)) {
          const permission = permissions.get(qualifiedName) ?? "always_allow";
          if (permission !== "never") filtered[qualifiedName] = tool;
        }

        const filteredCount = Object.keys(filtered).length;
        log.info("mcp.connected", { taskId, totalTools: Object.keys(allTools).length, allowedTools: filteredCount });
        return filteredCount > 0 ? filtered : undefined;
      } catch (error) {
        log.warn("mcp.connect_failed", { taskId, error });
        return undefined;
      }
    },

    async getServerNames(taskId) {
      return clientManager.getServerNames(taskId);
    },

    async disconnect(taskId) {
      void clientManager.disconnect(taskId);
    },
  };
}
