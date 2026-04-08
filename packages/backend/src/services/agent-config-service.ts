import { stepCountIs, type StopCondition, type ToolSet } from "ai";

import { SUBAGENT_EXCLUDED_TOOLS, type AgentDetail, type ModelTier } from "@zapvol/common";

import { stopOnComplete } from "../agent/tools/stop-conditions";
import type { SubagentDefinition } from "../agent/types";
import type { McpToolProvider } from "../infra/mcp-tool-provider";
import type { Logger } from "../logger";
import { noopLogger } from "../logger";
import type { ModelServiceInstance } from "./model-service";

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

export function createAgentConfigService(
  modelService: ModelServiceInstance,
  mcpToolProvider: McpToolProvider,
  log: Logger = noopLogger,
) {
  return {
    async resolveAgentConfig(userId: string, tier: ModelTier, explicitModelSlug?: string): Promise<AgentRuntimeConfig> {
      const [resolved, tierCfg] = await Promise.all([
        modelService.resolveModelSlug(userId, tier, explicitModelSlug),
        modelService.getTierConfig(tier),
      ]);

      const compactionModelId =
        tierCfg.compactionModelGatewayId ?? tierCfg.compactionModelSlug ?? "anthropic/claude-haiku-4.5";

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

    async resolveSubagentDefs(userId: string, tier: ModelTier, agents: AgentDetail[]): Promise<SubagentDefinition[]> {
      const tierCfg = await modelService.getTierConfig(tier);

      return Promise.all(
        agents.map(async (a) => {
          const resolved = await modelService.resolveModelSlug(userId, tier, a.modelId ?? undefined);
          const agentMaxSteps = a.config?.maxSteps ?? tierCfg.maxSteps;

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

    async connectMcpTools(userId: string, taskId: string): Promise<ToolSet | undefined> {
      return mcpToolProvider.connectAndGetTools(userId, taskId);
    },

    async disconnectMcpTools(taskId: string): Promise<void> {
      return mcpToolProvider.disconnect(taskId);
    },
  };
}

export type AgentConfigServiceInstance = ReturnType<typeof createAgentConfigService>;
