/**
 * Tool service — resolves agent runtime config (model, tier, tools, MCP).
 *
 * Extracts model/tier resolution and MCP connection logic from task-execution-service
 * into a focused service. Used by task-execution-service to prepare buildAgentStream params.
 */

import type { ToolSet } from "ai";

import type { ModelTier, ResolvedMcpServer } from "@zapvol/common";

import { createLogger } from "@/lib/logger";
import { mcpClientManager } from "@/lib/mcp-client-manager";
import type { Database } from "@/db";
import { createMcpServerService } from "@/services/mcp-server-service";
import { createModelService } from "@/services/model-service";

const log = createLogger("tool-service");

/** Resolved agent runtime config — everything needed to call buildAgentStream */
export interface AgentRuntimeConfig {
  tier: ModelTier;
  modelId: string;
  contextWindow: number;
  isUserKey: boolean;
  maxSteps: number;
  toolKeys: string[];
  compactionModelId: string;
}

export function createToolService(db: Database) {
  const modelService = createModelService(db);
  const mcpServerService = createMcpServerService(db);

  return {
    /**
     * Resolve agent runtime config from user tier + explicit model slug.
     *
     * Combines: creditService.getUserTier → modelService.resolveModelSlug → getTierConfig
     * into a single call that returns everything buildAgentStream needs.
     */
    async resolveAgentConfig(userId: string, tier: ModelTier, explicitModelSlug?: string): Promise<AgentRuntimeConfig> {
      const [resolved, tierCfg] = await Promise.all([
        modelService.resolveModelSlug(userId, tier, explicitModelSlug),
        modelService.getTierConfig(tier),
      ]);

      const compactionModelId =
        tierCfg.compactionModel?.gatewayModelId ?? tierCfg.compactionModel?.slug ?? "anthropic/claude-haiku-4.5";

      log.info("agent.config_resolved", {
        tier,
        requestedModel: explicitModelSlug,
        resolvedModel: resolved.gatewayModelId,
        isUserKey: resolved.isUserKey,
        maxSteps: tierCfg.maxSteps,
        toolCount: tierCfg.allowedTools.length,
      });

      return {
        tier,
        modelId: resolved.gatewayModelId,
        contextWindow: resolved.contextWindow,
        isUserKey: resolved.isUserKey,
        maxSteps: tierCfg.maxSteps,
        toolKeys: tierCfg.allowedTools,
        compactionModelId,
      };
    },

    /**
     * Connect MCP servers for a task and return merged tool set.
     *
     * Handles: list → filter authorized → resolve credentials → connect → get tools → filter by permission.
     * Non-fatal — returns undefined if no MCP servers or connection fails.
     */
    async connectMcpTools(userId: string, taskId: string): Promise<ToolSet | undefined> {
      try {
        const mcpList = await mcpServerService.list(userId);
        const authorizedServers = [...mcpList.system.filter((s) => s.installed && s.authorized), ...mcpList.user];

        if (authorizedServers.length === 0) return undefined;

        const resolvedServers = await Promise.all(
          authorizedServers.map((s) => mcpServerService.resolveServer(userId, s.id).catch(() => null)),
        );
        const validServers = resolvedServers.filter(Boolean) as ResolvedMcpServer[];

        if (validServers.length === 0) return undefined;

        // Connect and get all tools
        await mcpClientManager.connectForTask(taskId, validServers);
        const allTools = await mcpClientManager.getToolsForTask(taskId);

        // Load user tool permissions and filter
        const permissions = await mcpServerService.loadUserToolPermissions(
          userId,
          validServers.map((s) => ({ id: s.id, name: s.name })),
        );

        const filtered: ToolSet = {};
        for (const [qualifiedName, tool] of Object.entries(allTools)) {
          const permission = permissions.get(qualifiedName) ?? "always_allow";
          if (permission !== "never") {
            filtered[qualifiedName] = tool;
          }
        }

        const totalCount = Object.keys(allTools).length;
        const filteredCount = Object.keys(filtered).length;
        log.info("mcp.connected", { taskId, totalTools: totalCount, allowedTools: filteredCount });
        return Object.keys(filtered).length > 0 ? filtered : undefined;
      } catch (error) {
        log.warn("mcp.connect_failed", { taskId, error });
        return undefined;
      }
    },
  };
}

export type ToolService = ReturnType<typeof createToolService>;
