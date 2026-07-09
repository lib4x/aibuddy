import { isStepCount, type ToolSet } from "ai";

import {
  DEFAULT_APPROVAL_MODE,
  DEFAULT_COMPACTION_ENGINE,
  SUBAGENT_EXCLUDED_TOOLS,
  TOOL_NAME_ASK_USER_QUESTION,
  TOOL_NAME_CONFIRM,
  type CompactionEngineKind,
  type ModelRef,
  type ModelTier,
  type TaskApprovalMode,
} from "@zapvol/common";

import { loadoutStopConditions, stopOnComplete } from "../../agent";
import type { ReasoningEffort, RuntimeConfig, SubagentDefinition } from "../../agent";
import { DEFAULT_COMPACTION_CONTEXT_WINDOW } from "../../agent/compaction/config";
import { BUILT_IN_SUBAGENT_TYPES, createBuiltInSubagents, internalOnlyToolsForMainAgent } from "../../agent/subagents";
import type { McpToolProvider } from "../../infra/mcp-tool-provider";
import { getLogger } from "../../logger";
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

/**
 * Bundle the tier's platform compaction model id with its context window. Both come from
 * the tier config (the `compaction_model_id` catalog FK is JOINed in `getTierConfig`), so
 * the window is DB-truthful. {@link DEFAULT_COMPACTION_CONTEXT_WINDOW} is the last-resort
 * floor only when a tier has no compaction model configured at all.
 *
 * Used for PLATFORM runs only — BYOK runs use the user's main model (see buildRuntimeConfig).
 */
function resolveCompactionModel(tierCfg: {
  compactionModelGatewayId?: string | null;
  compactionModelSlug?: string | null;
  compactionModelContextWindow?: number | null;
}): ModelRef {
  return {
    id: pickCompactionModelId(tierCfg),
    slug: tierCfg.compactionModelSlug ?? undefined,
    contextWindow: tierCfg.compactionModelContextWindow ?? DEFAULT_COMPACTION_CONTEXT_WINDOW,
  };
}

const log = getLogger("agent-config-service");

export function createAgentRuntimeService(
  modelService: ModelService,
  agentService: AgentService,
  mcpToolProvider: McpToolProvider,
) {
  return {
    async buildRuntimeConfig(
      userId: string,
      tier: ModelTier,
      modelSlug?: string,
      modelProvider?: string,
      approvalMode?: TaskApprovalMode | null,
      compactionEngine?: CompactionEngineKind | null,
      reasoning?: ReasoningEffort | null,
    ): Promise<RuntimeConfig> {
      const tierCfg = await modelService.getTierConfig(tier);

      const slug = modelSlug ?? tierCfg.defaultModelSlug;
      const provider = modelProvider ?? "platform";
      if (!slug) throw new Error(`Default model not configured for tier: ${tier}`);

      const resolved = await modelService.resolveModel(userId, tier, slug, provider);

      // Compaction model + credential:
      //   - platform main model → OUR tier-configured compaction model, via gateway (we pay).
      //   - BYOK main model → the user's OWN main model on their key (they pay; data stays on
      //     their provider; the provider always matches the key, so no cross-provider hole).
      const useByokCompaction = resolved.isUserKey && !!resolved.providerKey;
      const compactionModel: ModelRef = useByokCompaction
        ? { id: resolved.gatewayModelId, slug: resolved.slug, contextWindow: resolved.contextWindow }
        : resolveCompactionModel(tierCfg);
      // Single-entry map (main provider → main key) — the only key compaction can need,
      // since BYOK compaction IS the main model. Undefined for platform → gateway.
      const compactionProviderKeys =
        useByokCompaction && resolved.providerKey
          ? { [resolved.gatewayModelId.split("/")[0]]: resolved.providerKey }
          : undefined;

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

      // Compaction engine is task-bound (captured at create, immutable) — same
      // contract as the model: the read path and write path must agree on one
      // engine, so it can't change across a task's turns. Null/legacy falls back
      // to the default (`rolling`).
      const resolvedCompactionEngine = compactionEngine ?? DEFAULT_COMPACTION_ENGINE;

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
        compactionEngine: resolvedCompactionEngine,
      });

      return {
        model: { id: resolved.gatewayModelId, slug: resolved.slug, contextWindow: resolved.contextWindow },
        maxSteps: tierCfg.maxSteps,
        toolKeys: mainToolKeys,
        stopConditions: [stopOnComplete(), ...loadoutStopConditions(mainToolKeys), isStepCount(tierCfg.maxSteps)],
        compactionModel,
        compactionProviderKeys,
        compactionEngine: resolvedCompactionEngine,
        // 思考模式:per-message。调用方从本轮用户消息 metadata.reasoning 读入并传进来;
        // 缺省(null / 未开启)→ "none"(见 RuntimeConfig.reasoning)。
        reasoning: reasoning ?? "none",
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
      const compactionModel = resolveCompactionModel(tierCfg);

      const builtIn = createBuiltInSubagents({
        allowedTools: tierCfg.allowedTools,
        defaultModelId: resolvedDefault.gatewayModelId,
        defaultContextWindow: resolvedDefault.contextWindow,
        compactionModel,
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
            model: { id: resolved.gatewayModelId, slug: resolved.slug, contextWindow: resolved.contextWindow },
            maxSteps: agentMaxSteps,
            stopConditions: [stopOnComplete(), ...loadoutStopConditions(toolKeys), isStepCount(agentMaxSteps)],
            toolKeys,
            compactionModel,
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

export type AgentRuntimeService = ReturnType<typeof createAgentRuntimeService>;
