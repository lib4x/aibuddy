import { stepCountIs, type ToolSet } from "ai";

import {
  DEFAULT_APPROVAL_MODE,
  SUBAGENT_EXCLUDED_TOOLS,
  TOOL_NAME_ASK_USER_QUESTION,
  TOOL_NAME_CONFIRM,
  type ModelTier,
  type TaskApprovalMode,
} from "@zapvol/common";

import { BUILT_IN_SUBAGENT_TYPES, createBuiltInSubagents, internalOnlyToolsForMainAgent } from "../../agent/subagents";
import { stopOnComplete } from "../../agent/tools/stop-conditions";
import type { AgentRunConfig, SubagentDefinition } from "../../agent/types";
import type { McpToolProvider } from "../../infra/mcp-tool-provider";
import type { Logger } from "../../logger";
import { noopLogger } from "../../logger";
import type { ModelService } from "../model-service";
import type { AgentService } from "./agent-service";

/** Default compaction (cheap) model when the tier config doesn't pin one. */
export const DEFAULT_COMPACTION_MODEL_ID = "anthropic/claude-haiku-4.5";

/**
 * Approval mode → which "ask the human" tools to STRIP from the loadout.
 *
 * The codebase has no runtime risk gate (`riskLevel` is display-only), so the
 * only lever an approval mode has is which approval/clarification tools the
 * agent is even given. See {@link TaskApprovalMode}.
 */
const APPROVAL_GATED_TOOLS: Record<TaskApprovalMode, readonly string[]> = {
  ask: [],
  auto: [TOOL_NAME_ASK_USER_QUESTION],
  full: [TOOL_NAME_ASK_USER_QUESTION, TOOL_NAME_CONFIRM],
};

/** Resolve the compaction model for a tier — gateway-id wins, then slug, then platform default. */
function pickCompactionModelId(tierCfg: {
  compactionModelGatewayId?: string | null;
  compactionModelSlug?: string | null;
}): string {
  return tierCfg.compactionModelGatewayId ?? tierCfg.compactionModelSlug ?? DEFAULT_COMPACTION_MODEL_ID;
}

export function createAgentConfigService(
  modelService: ModelService,
  agentService: AgentService,
  mcpToolProvider: McpToolProvider,
  log: Logger = noopLogger,
) {
  return {
    async buildAgentConfig(
      userId: string,
      tier: ModelTier,
      modelSlug?: string,
      modelProvider?: string,
      approvalMode?: TaskApprovalMode | null,
    ): Promise<AgentRunConfig> {
      const tierCfg = await modelService.getTierConfig(tier);

      const slug = modelSlug ?? tierCfg.defaultModelSlug;
      const provider = modelProvider ?? "platform";
      if (!slug) throw new Error(`Default model not configured for tier: ${tier}`);

      const resolved = await modelService.resolveModel(userId, tier, slug, provider);

      const compactionModelId = pickCompactionModelId(tierCfg);

      // Strip tools that are only loaded inside built-in subagents (e.g. `browser`
      // for the BUA subagent). Their presence in the tier's `allowedTools` still
      // acts as the tier gate for the subagent — but the main agent itself does
      // not receive them directly.
      const internalOnly = internalOnlyToolsForMainAgent();
      let mainToolKeys = internalOnly.size
        ? tierCfg.allowedTools.filter((t) => !internalOnly.has(t))
        : tierCfg.allowedTools;

      // Approval-mode loadout filter — strip the "ask the human" tools the mode
      // doesn't want. Null/legacy tasks fall back to the default (strips nothing).
      const resolvedApprovalMode = approvalMode ?? DEFAULT_APPROVAL_MODE;
      const gated = APPROVAL_GATED_TOOLS[resolvedApprovalMode];
      if (gated.length > 0) {
        const gatedSet = new Set(gated);
        mainToolKeys = mainToolKeys.filter((t) => !gatedSet.has(t));
      }

      log.info("agent.config_resolved", {
        tier,
        requestedModel: modelSlug,
        resolvedModel: resolved.gatewayModelId,
        isUserKey: resolved.isUserKey,
        hasProviderKey: !!resolved.providerKey,
        maxSteps: tierCfg.maxSteps,
        toolCount: mainToolKeys.length,
        internalOnlyCount: tierCfg.allowedTools.length - mainToolKeys.length,
        approvalMode: resolvedApprovalMode,
      });

      return {
        modelId: resolved.gatewayModelId,
        contextWindow: resolved.contextWindow,
        maxSteps: tierCfg.maxSteps,
        toolKeys: mainToolKeys,
        stopConditions: [stopOnComplete(), stepCountIs(tierCfg.maxSteps)],
        compactionModelId,
        providerKey: resolved.providerKey,
      };
    },

    async buildSubagentDefs(userId: string, tier: ModelTier): Promise<SubagentDefinition[]> {
      const [agents, tierCfg] = await Promise.all([agentService.listDetails(), modelService.getTierConfig(tier)]);

      const defaultSlug = tierCfg.defaultModelSlug;
      if (!defaultSlug) throw new Error(`Default model not configured for tier: ${tier}`);

      // Resolve the tier default once — built-in subagents reuse this as their
      // model. DB-defined agents may still override via their own `modelId`.
      const resolvedDefault = await modelService.resolveModel(userId, tier, defaultSlug, "platform");

      // Tier-level compaction model — every subagent inherits the same cheap model
      // so all rounds on a tier compress consistently. Subagents also need compaction
      // to avoid context-window OOM during long ReAct loops (e.g. browser subagent's
      // extract → click → wait chain).
      const compactionModelId = pickCompactionModelId(tierCfg);

      const builtIn = createBuiltInSubagents({
        allowedTools: tierCfg.allowedTools,
        defaultModelId: resolvedDefault.gatewayModelId,
        defaultContextWindow: resolvedDefault.contextWindow,
        compactionModelId,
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
            contextWindow: resolved.contextWindow,
            maxSteps: agentMaxSteps,
            stopConditions: [stopOnComplete(), stepCountIs(agentMaxSteps)],
            toolKeys,
            compactionModelId,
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

export type AgentConfigService = ReturnType<typeof createAgentConfigService>;
