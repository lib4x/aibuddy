import { stepCountIs, ToolLoopAgent } from "ai";

import { createModel } from "./model";
import { promptRegistry } from "./prompt-registry";
import { filterToolsByCapabilities, getServerTools } from "./tools";
import { stopOnComplete } from "./tools/stop-conditions";
import type { AgentBuildConfig } from "./types";

/** Default max steps for agent loop */
const DEFAULT_MAX_STEPS = 20;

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
  async create(config: AgentBuildConfig): Promise<ToolLoopAgent> {
    const { context, tier } = config;
    const maxSteps = config.maxSteps ?? DEFAULT_MAX_STEPS;
    const toolKeys = config.toolKeys ?? [];

    // Phase C: modelService.getTierConfig(tier) → resolve from DB
    const model = createModel(config.modelId, config.providerKeys);

    // Capability filtering
    const capabilities = context.sandbox?.capabilities;
    const effectiveToolKeys = capabilities ? filterToolsByCapabilities(toolKeys, capabilities) : toolKeys;

    // Write tier into context for downstream layers
    context.tier = tier;

    // 4-layer prompt assembly: main + memory + tools + environment
    const instructions = await promptRegistry.resolve(
      {
        context,
        tier,
        toolKeys: effectiveToolKeys,
        memory: config.memory,
      },
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      model as any,
    );

    // Load tool instances + merge MCP tools
    const coreTools = await getServerTools(effectiveToolKeys, context, capabilities);
    const tools = config.mcpTools ? { ...coreTools, ...config.mcpTools } : coreTools;

    return new ToolLoopAgent({
      id: context.taskId,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      model: model as any,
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
