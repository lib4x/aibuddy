import { isStepCount, type StopCondition, type ToolSet } from "ai";

import {
  DEFAULT_PLANNING_MODE,
  selectPlanningTool,
  SUBAGENT_EXCLUDED_TOOLS,
  type ModelRef,
  type ModelTier,
  type PlanningMode,
} from "@aibuddy/common";
import { parseModelId, usesAnthropicProtocol } from "@aibuddy/ai";
import { DEFAULT_COMPACTION_CONTEXT_WINDOW } from "@aibuddy/compaction";
import { getLogger } from "@aibuddy/logger";
import { MEMORY_RECALL_MODEL_ID } from "@aibuddy/memory";

import { ALL_TOOL_KEYS, loadoutStopConditions, resolveLoadout, stopOnComplete } from "../../agent";
import type { ResolvedAgentRuntime, ScenarioKind, SubagentDefinition } from "../../agent";
import { BUILT_IN_SUBAGENT_TYPES, createBuiltInSubagents, internalOnlyToolsForMainAgent } from "../../agent/subagents";
import type { McpToolProvider } from "../../infra/mcp-tool-provider";
import type { ModelService } from "../model-service";
import type { AgentService } from "./agent-service";

/** Default compaction (cheap) model when the tier config doesn't pin one. */
export const DEFAULT_COMPACTION_MODEL_ID = "anthropic/claude-haiku-4.5";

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
 * Used for PLATFORM runs only — BYOK runs use the user's main model (see buildAgentRuntime).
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

/**
 * Shared run-spec tail — the identical "shape the loadout, derive stop conditions"
 * assembly BOTH the main-agent runtime and every subagent def go through (a subagent
 * is just another agent run). Drops excluded tools, collapses the planning capability
 * to the chosen mode so the model never sees two planning systems, and builds the
 * standard [complete, loadout-specific, step-cap] stop-condition stack. The two callers
 * differ only in their inputs (base loadout, exclusion set, planning mode, step cap).
 */
function composeLoadoutStops(
  baseKeys: readonly string[],
  opts: { exclude?: ReadonlySet<string>; planningMode: PlanningMode; maxSteps: number },
): { toolKeys: string[]; stopConditions: StopCondition<ToolSet>[] } {
  const filtered = opts.exclude?.size ? baseKeys.filter((t) => !opts.exclude!.has(t)) : [...baseKeys];
  const toolKeys = selectPlanningTool(filtered, opts.planningMode);
  return {
    toolKeys,
    stopConditions: [stopOnComplete(), ...loadoutStopConditions(toolKeys), isStepCount(opts.maxSteps)],
  };
}

const log = getLogger("agent-config-service");

export interface AgentConfigService {
  buildAgentRuntime(
    userId: string,
    tier: ModelTier,
    modelSlug?: string,
    modelProvider?: string,
    planningMode?: PlanningMode | null,
    /** The run's scenario — decides the tool loadout. Defaults to the broad `task` set. */
    scenarioKind?: ScenarioKind,
  ): Promise<ResolvedAgentRuntime>;
  buildSubagentDefs(userId: string, tier: ModelTier, opts?: { hasKnowledge?: boolean }): Promise<SubagentDefinition[]>;
  connectMcpTools(userId: string, taskId: string): Promise<ToolSet | undefined>;
  /** Connected MCP server names for a task — for tool-discovery's per-server grouping. */
  getMcpServerNames(taskId: string): Promise<string[]>;
  disconnectMcpTools(taskId: string): Promise<void>;
}

export function createAgentConfigService(
  modelService: ModelService,
  agentService: AgentService,
  mcpToolProvider: McpToolProvider,
): AgentConfigService {
  return {
    async buildAgentRuntime(
      userId: string,
      tier: ModelTier,
      modelSlug?: string,
      modelProvider?: string,
      planningMode?: PlanningMode | null,
      scenarioKind: ScenarioKind = "task",
    ): Promise<ResolvedAgentRuntime> {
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
      const compactionProviderKey = useByokCompaction ? resolved.providerKey : undefined;
      const memoryRecallProviderKey =
        compactionProviderKey && parseModelId(compactionModel.id).prefix === parseModelId(MEMORY_RECALL_MODEL_ID).prefix
          ? compactionProviderKey
          : undefined;

      // Tools are decided by the run's SCENARIO, not by tier — tier controls quota/model
      // only (see the capability-universal decision, so `tier_configs.allowedTools` is
      // vestigial). `resolveLoadout(kind)` gives the scenario's base set: `task` is the
      // broad general-assistant loadout (all built-ins minus scenario-only product tools
      // like matching/workbench); scoped passes (match/enrich/deep_enrich) are narrow.
      // `composeLoadoutStops` then strips internal-only tools (e.g. `knowledge`, loaded
      // inside the knowledge subagent), collapses the planning capability to the chosen
      // mode (so the model never sees both write_todos and plan/advance), and derives the
      // stop conditions. Bound at create, immutable across turns (like model — cache prefix).
      const resolvedPlanningMode = planningMode ?? DEFAULT_PLANNING_MODE;
      const { toolKeys: mainToolKeys, stopConditions } = composeLoadoutStops(resolveLoadout(scenarioKind), {
        exclude: internalOnlyToolsForMainAgent(),
        planningMode: resolvedPlanningMode,
        maxSteps: tierCfg.maxSteps,
      });

      log.info("agent.config_resolved", {
        tier,
        requestedModel: modelSlug,
        resolvedModel: resolved.gatewayModelId,
        isUserKey: resolved.isUserKey,
        hasProviderKey: !!resolved.providerKey,
        maxSteps: tierCfg.maxSteps,
        scenarioKind,
        toolCount: mainToolKeys.length,
        planningMode: resolvedPlanningMode,
      });

      const model = { id: resolved.gatewayModelId, slug: resolved.slug, contextWindow: resolved.contextWindow };
      return {
        config: {
          model,
          maxSteps: tierCfg.maxSteps,
          toolKeys: mainToolKeys,
          stopConditions,
          reasoningProtocol: usesAnthropicProtocol(model.id, resolved.providerKey) ? "anthropic" : "other",
          reasoning: resolved.reasoningEffort ?? "none",
        },
        modelSetup: {
          executionProviderKey: resolved.providerKey,
          memoryRecallProviderKey,
          compaction: {
            model: compactionModel,
            providerKey: compactionProviderKey,
            credentialSource: useByokCompaction ? "user" : "platform",
          },
        },
      };
    },

    async buildSubagentDefs(
      userId: string,
      tier: ModelTier,
      opts?: { hasKnowledge?: boolean },
    ): Promise<SubagentDefinition[]> {
      const [agents, tierCfg] = await Promise.all([agentService.listDetails(), modelService.getTierConfig(tier)]);

      const defaultSlug = tierCfg.defaultModelSlug;
      if (!defaultSlug) throw new Error(`Default model not configured for tier: ${tier}`);

      // Resolve the tier default once — built-in subagents reuse this as their
      // model. DB-defined agents may still override via their own `modelId`.
      const resolvedDefault = await modelService.resolveModel(userId, tier, defaultSlug, "platform");

      // Tier-level compaction model — every subagent inherits the same cheap model
      // so all rounds on a tier compress consistently. Subagents also need compaction
      // to avoid context-window OOM during long ReAct loops (e.g. the knowledge
      // subagent's search → read → answer chain).
      const compactionModel = resolveCompactionModel(tierCfg);

      const builtIn = createBuiltInSubagents({
        // Universal capability (see buildAgentRuntime) — subagent gates read the full
        // set, not the tier allowlist.
        allowedTools: ALL_TOOL_KEYS,
        defaultModelId: resolvedDefault.gatewayModelId,
        defaultContextWindow: resolvedDefault.contextWindow,
        compactionModel,
        maxSteps: tierCfg.maxSteps,
        hasKnowledge: opts?.hasKnowledge ?? false,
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
          //   - null    → inherit the universal capability set (ALL_TOOL_KEYS)
          //   - "*"     → wildcard, same as null (db-seed convention for general)
          //   - string[] → explicit per-agent subset (this IS a real restriction knob)
          // Subagents carry no per-task planning mode → use the platform default; still resolve so a
          // DB agent inheriting the full toolset never gets both planning systems at once.
          const baseTools = Array.isArray(a.tools) && a.tools.length > 0 ? a.tools : [...ALL_TOOL_KEYS];
          // Same run-spec tail as the main agent (a subagent is just another agent run):
          // drop subagent-excluded tools, collapse planning, derive stop conditions.
          const { toolKeys, stopConditions } = composeLoadoutStops(baseTools, {
            exclude: SUBAGENT_EXCLUDED_TOOLS,
            planningMode: DEFAULT_PLANNING_MODE,
            maxSteps: agentMaxSteps,
          });

          return {
            type: a.slug,
            description: a.description ?? a.name,
            model: { id: resolved.gatewayModelId, slug: resolved.slug, contextWindow: resolved.contextWindow },
            maxSteps: agentMaxSteps,
            stopConditions,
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

    /** Connected MCP server names for a task — for tool-discovery's per-server grouping. */
    async getMcpServerNames(taskId: string): Promise<string[]> {
      return mcpToolProvider.getServerNames(taskId);
    },

    async disconnectMcpTools(taskId: string): Promise<void> {
      return mcpToolProvider.disconnect(taskId);
    },
  };
}
