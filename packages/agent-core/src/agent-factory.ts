import { stepCountIs, ToolLoopAgent } from "ai";

import { createModel } from "./model";
import { promptRegistry } from "./prompt-registry";
import { skillRegistry } from "./skill-registry";
import { filterToolsByCapabilities, getServerTools } from "./tools";
import { stopOnComplete } from "./tools/stop-conditions";
import type { AgentBuildParams } from "./types";

/** Default max steps for agent loop */
const DEFAULT_MAX_STEPS = 50;

/**
 * Agent Factory — builds a ToolLoopAgent.
 *
 * Mirrors myna's agentFactory:
 * - Resolves model from config (Phase C: DB tier resolution)
 * - Composes system instructions via promptRegistry (4-layer assembly)
 * - Loads tools via getServerTools (with capability filtering)
 * - Creates ToolLoopAgent with stopWhen conditions
 * - Injects prepareStep hook for caller-defined logic
 */
export const agentFactory = {
  async create(config: AgentBuildParams): Promise<ToolLoopAgent> {
    const { context } = config;
    const tier = config.tier ?? "pro";
    const log = config.logger.child({ module: "agent-factory" });
    const maxSteps = config.maxSteps ?? DEFAULT_MAX_STEPS;

    // Propagate logger to skill registry singleton
    skillRegistry.setLogger(config.logger);
    const toolKeys = config.toolKeys ?? [];

    // Phase C: modelService.getTierConfig(tier) → resolve from DB
    const model = createModel(config.modelId, config.providerKeys);

    // Capability filtering
    const capabilities = context.sandbox?.capabilities;
    const effectiveToolKeys = capabilities ? filterToolsByCapabilities(toolKeys, capabilities) : toolKeys;

    // Write tier into context for downstream layers
    context.tier = tier;

    // 4-layer prompt assembly: main + agent instructions + memory + tools + environment
    const instructions = await promptRegistry.resolve(
      {
        context,
        tier,
        toolKeys: effectiveToolKeys,
        memory: config.memory,
        agentInstructions: config.agentInstructions,
      },
      model,
    );

    // Load tool instances + merge MCP tools
    const coreTools = await getServerTools(effectiveToolKeys, context, capabilities);
    const tools = config.mcpTools ? { ...coreTools, ...config.mcpTools } : coreTools;

    log.info("agent.created", {
      taskId: context.taskId,
      tier,
      modelId: config.modelId,
      maxSteps,
      toolCount: Object.keys(tools).length,
      coreToolCount: Object.keys(coreTools).length,
      mcpToolCount: config.mcpTools ? Object.keys(config.mcpTools).length : 0,
      effectiveToolKeys: effectiveToolKeys.length,
    });

    return new ToolLoopAgent({
      id: context.taskId,
      model: model,
      instructions,
      tools,
      stopWhen: [stepCountIs(maxSteps), stopOnComplete()],
      prepareStep: config.prepareStep,
      experimental_context: context,
      providerOptions: {
        openai: { reasoningEffort: "low" },
        anthropic: {
          cacheControl: { type: "ephemeral" as const },
        },
      },
    });
  },
};
