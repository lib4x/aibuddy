import type { ResolvedMcpServer } from "@zapvol/common";
import type { McpService, McpToolProvider } from "@zapvol/backend";

import { createLogger } from "@/lib/logger";
import { mcpClientManager } from "@/lib/mcp-client-manager";

const log = createLogger("mcp-tool-provider");

export function createServerMcpToolProvider(mcpService: McpService): McpToolProvider {
  return {
    async connectAndGetTools(userId, taskId) {
      try {
        const mcpList = await mcpService.listServers(userId);
        // system: must be installed + authorized (credentials present & unexpired).
        // user: must be enabled — a user-disabled server is skipped, not connected.
        const authorizedServers = [
          ...mcpList.system.filter((s) => s.installed && s.authorized),
          ...mcpList.user.filter((s) => s.enabled),
        ];

        if (authorizedServers.length === 0) return undefined;

        const resolvedServers = await Promise.all(
          authorizedServers.map((s) => mcpService.resolveServer(userId, s.id).catch(() => null)),
        );
        const validServers = resolvedServers.filter(Boolean) as ResolvedMcpServer[];

        if (validServers.length === 0) return undefined;

        await mcpClientManager.connect(taskId, validServers);
        const allTools = await mcpClientManager.getTools(taskId);

        const permissions = await mcpService.loadUserToolPermissions(
          userId,
          validServers.map((s) => ({ id: s.id, name: s.name })),
        );

        const filtered: Record<string, unknown> = {};
        for (const [qualifiedName, tool] of Object.entries(allTools)) {
          const permission = permissions.get(qualifiedName) ?? "always_allow";
          if (permission !== "never") {
            filtered[qualifiedName] = tool;
          }
        }

        const totalCount = Object.keys(allTools).length;
        const filteredCount = Object.keys(filtered).length;
        log.info("mcp.connected", { taskId, totalTools: totalCount, allowedTools: filteredCount });
        return Object.keys(filtered).length > 0 ? (filtered as any) : undefined;
      } catch (error) {
        log.warn("mcp.connect_failed", { taskId, error });
        return undefined;
      }
    },

    async disconnect(taskId) {
      void mcpClientManager.disconnect(taskId);
    },
  };
}
