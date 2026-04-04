/**
 * Agent config service — resolves agent runtime configuration.
 *
 * Responsible for assembling everything an agent needs before execution:
 * - Model resolution (tier → gateway model ID)
 * - Tool keys + stop conditions (tier-based)
 * - Compaction model selection
 * - MCP server connection + tool permission filtering
 */

import { stepCountIs, type StopCondition, type ToolSet } from "ai";

import { SUBAGENT_EXCLUDED_TOOLS, type AgentDetail, type ModelTier, type ResolvedMcpServer } from "@zapvol/common";
import { stopOnComplete, type SubagentDefinition } from "@zapvol/agent-core";

import { createLogger } from "@/lib/logger";
import { mcpClientManager } from "@/lib/mcp-client-manager";
import type { Database } from "@/db";
import { createMcpServerService } from "@/services/mcp-server-service";
import { createModelService } from "@/services/model-service";

const log = createLogger("agent-config");

/** Resolved agent runtime config — everything needed to call buildAgentStream */
export interface AgentRuntimeConfig {
  tier: ModelTier;
  modelId: string;
  contextWindow: number;
  isUserKey: boolean;
  maxSteps: number;
  toolKeys: string[];
  stopConditions: StopCondition<ToolSet>[];
  compactionModelId: string;
}

export function createAgentConfigService(db: Database) {
  const modelService = createModelService(db);
  const mcpServerService = createMcpServerService(db);

  return {
    /**
     * Resolve agent runtime config from user tier + explicit model slug.
     *
     * Combines: modelService.resolveModelSlug + getTierConfig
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
        stopConditions: [stopOnComplete(), stepCountIs(tierCfg.maxSteps)],
        compactionModelId,
      };
    },

    /**
     * Resolve SubagentDefinition[] from DB agent records + tier config.
     *
     * Subagent-specific rules:
     * - No `task` tool (prevent recursive spawning)
     * - No `ask_user_question` / `confirm` (subagent receives clear, executable tasks)
     * - Agent's own tools/modelId/maxSteps override tier defaults when specified
     */
    async resolveSubagentDefs(userId: string, tier: ModelTier, agents: AgentDetail[]): Promise<SubagentDefinition[]> {
      const tierCfg = await modelService.getTierConfig(tier);

      return Promise.all(
        agents.map(async (a) => {
          const resolved = await modelService.resolveModelSlug(userId, tier, a.modelId ?? undefined);
          const agentMaxSteps = a.config?.maxSteps ?? tierCfg.maxSteps;

          // Agent's own tools if specified, otherwise tier defaults — then filter exclusions
          const baseTools = a.tools?.length ? a.tools : tierCfg.allowedTools;
          const toolKeys = baseTools.filter((t) => !SUBAGENT_EXCLUDED_TOOLS.has(t));

          return {
            type: a.slug,
            description: a.description ?? a.name,
            modelId: resolved.gatewayModelId,
            maxSteps: agentMaxSteps,
            stopConditions: [stopOnComplete(), stepCountIs(agentMaxSteps)],
            toolKeys,
            instructions: a.instructions ?? undefined,
          };
        }),
      );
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

export type AgentConfigService = ReturnType<typeof createAgentConfigService>;
