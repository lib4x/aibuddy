import { stepCountIs, type StopCondition, type ToolSet } from "ai";

import { SUBAGENT_EXCLUDED_TOOLS, type ModelTier } from "@zapvol/common";

import type { ProviderKey } from "../agent/model";
import { stopOnComplete } from "../agent/tools/stop-conditions";
import type { SubagentDefinition } from "../agent/types";
import type { McpToolProvider } from "../infra/mcp-tool-provider";
import type { Logger } from "../logger";
import { noopLogger } from "../logger";
import type { AgentServiceInstance } from "./agent-service";
import type { ModelServiceInstance } from "./model-service";

/** Resolved agent runtime config — everything needed to call runAgentStream */
export interface AgentRuntimeConfig {
  tier: ModelTier;
  modelId: string;
  contextWindow: number;
  isUserKey: boolean;
  maxSteps: number;
  toolKeys: string[];
  stopConditions: StopCondition<ToolSet>[];
  compactionModelId: string;
  /** Provider key for BYOK model; undefined when using platform gateway */
  providerKey?: ProviderKey;
}

export function createAgentConfigService(
  modelService: ModelServiceInstance,
  agentService: AgentServiceInstance,
  mcpToolProvider: McpToolProvider,
  log: Logger = noopLogger,
) {
  return {
    async resolveAgentConfig(
      userId: string,
      tier: ModelTier,
      modelSlug?: string,
      modelProvider?: string,
    ): Promise<AgentRuntimeConfig> {
      const tierCfg = await modelService.getTierConfig(tier);

      const slug = modelSlug ?? tierCfg.defaultModelSlug;
      const provider = modelProvider ?? "platform";
      if (!slug) throw new Error(`Default model not configured for tier: ${tier}`);

      const resolved = await modelService.resolveModel(userId, tier, slug, provider);

      const compactionModelId =
        tierCfg.compactionModelGatewayId ?? tierCfg.compactionModelSlug ?? "anthropic/claude-haiku-4.5";

      log.info("agent.config_resolved", {
        tier,
        requestedModel: modelSlug,
        resolvedModel: resolved.gatewayModelId,
        isUserKey: resolved.isUserKey,
        hasProviderKey: !!resolved.providerKey,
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
        providerKey: resolved.providerKey,
      };
    },

    async resolveSubagentDefs(userId: string, tier: ModelTier): Promise<SubagentDefinition[]> {
      const [agents, tierCfg] = await Promise.all([agentService.listDetails(), modelService.getTierConfig(tier)]);

      const defaultSlug = tierCfg.defaultModelSlug;
      if (!defaultSlug) throw new Error(`Default model not configured for tier: ${tier}`);

      return Promise.all(
        agents.map(async (a) => {
          const resolved = await modelService.resolveModel(userId, tier, a.modelId ?? defaultSlug, "platform");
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
