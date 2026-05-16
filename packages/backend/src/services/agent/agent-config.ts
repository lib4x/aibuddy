import { stepCountIs, type StopCondition, type ToolSet } from "ai";

import { SUBAGENT_EXCLUDED_TOOLS, type ModelTier } from "@zapvol/common";

import type { ProviderKey } from "../../agent/model";
import { BUILT_IN_SUBAGENT_TYPES, internalOnlyToolsForMainAgent, resolveBuiltInSubagents } from "../../agent/subagents";
import { stopOnComplete } from "../../agent/tools/stop-conditions";
import type { SubagentDefinition } from "../../agent/types";
import type { McpToolProvider } from "../../infra/mcp-tool-provider";
import type { Logger } from "../../logger";
import { noopLogger } from "../../logger";
import type { ModelServiceInstance } from "../model-service";
import type { AgentServiceInstance } from "./agent-service";

/** Resolved agent runtime config — everything needed to call runAgentRound */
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

      // Strip tools that are only loaded inside built-in subagents (e.g. `browser`
      // for the BUA subagent). Their presence in the tier's `allowedTools` still
      // acts as the tier gate for the subagent — but the main agent itself does
      // not receive them directly.
      const internalOnly = internalOnlyToolsForMainAgent();
      const mainToolKeys = internalOnly.size
        ? tierCfg.allowedTools.filter((t) => !internalOnly.has(t))
        : tierCfg.allowedTools;

      log.info("agent.config_resolved", {
        tier,
        requestedModel: modelSlug,
        resolvedModel: resolved.gatewayModelId,
        isUserKey: resolved.isUserKey,
        hasProviderKey: !!resolved.providerKey,
        maxSteps: tierCfg.maxSteps,
        toolCount: mainToolKeys.length,
        internalOnlyCount: tierCfg.allowedTools.length - mainToolKeys.length,
      });

      return {
        tier,
        modelId: resolved.gatewayModelId,
        contextWindow: resolved.contextWindow,
        isUserKey: resolved.isUserKey,
        maxSteps: tierCfg.maxSteps,
        toolKeys: mainToolKeys,
        stopConditions: [stopOnComplete(), stepCountIs(tierCfg.maxSteps)],
        compactionModelId,
        providerKey: resolved.providerKey,
      };
    },

    async resolveSubagentDefs(userId: string, tier: ModelTier): Promise<SubagentDefinition[]> {
      const [agents, tierCfg] = await Promise.all([agentService.listDetails(), modelService.getTierConfig(tier)]);

      const defaultSlug = tierCfg.defaultModelSlug;
      if (!defaultSlug) throw new Error(`Default model not configured for tier: ${tier}`);

      // Resolve the tier default once — built-in subagents reuse this as their
      // model. DB-defined agents may still override via their own `modelId`.
      const resolvedDefault = await modelService.resolveModel(userId, tier, defaultSlug, "platform");

      const builtIn = resolveBuiltInSubagents({
        allowedTools: tierCfg.allowedTools,
        defaultModelId: resolvedDefault.gatewayModelId,
        maxSteps: tierCfg.maxSteps,
      });

      const fromDb = await Promise.all(
        agents.map(async (a): Promise<SubagentDefinition | null> => {
          // Built-ins take precedence over DB records on slug collision so the
          // platform capability can't be accidentally shadowed by a user config.
          if (BUILT_IN_SUBAGENT_TYPES.has(a.slug)) {
            log.warn("agent.subagent.shadowed_by_builtin", { slug: a.slug });
            return null;
          }
          const resolved = await modelService.resolveModel(userId, tier, a.modelId ?? defaultSlug, "platform");
          const agentMaxSteps = a.config?.maxSteps ?? tierCfg.maxSteps;

          // `agent.tools` is jsonb; three shapes the seed/admin produce:
          //   - null    → inherit tier allowedTools
          //   - "*"     → wildcard, same as null (db-seed convention for general)
          //   - string[] → explicit subset
          const baseTools = Array.isArray(a.tools) && a.tools.length > 0 ? a.tools : tierCfg.allowedTools;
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

      return [...builtIn, ...fromDb.filter((x): x is SubagentDefinition => x !== null)];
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
