import { ToolLoopAgent } from "ai";

import { createModel } from "./model";
import { promptRegistry } from "./prompt-registry";
import { skillRegistry } from "./skill-registry";
import { filterToolsByCapabilities, getServerTools } from "./tools";
import type { AgentBuildParams } from "./types";

/**
 * Agent Factory — builds a ToolLoopAgent.
 *
 * Pure mechanism: receives fully-resolved params from business layer,
 * assembles the agent without making any policy decisions.
 *
 * Business layer is responsible for:
 * - Model selection (modelId is required)
 * - Tool selection (toolKeys is required)
 * - Stop conditions (stopConditions is required)
 * - Max steps (maxSteps is required)
 * - Provider options (providerOptions is optional)
 */
export const agentFactory = {
  async create(config: AgentBuildParams): Promise<ToolLoopAgent> {
    const { context } = config;
    const log = config.logger.child({ module: "agent-factory" });

    // Propagate logger to skill registry singleton
    skillRegistry.setLogger(config.logger);

    const model = createModel(config.modelId, config.providerKeys);

    // Capability filtering — narrow toolKeys to what sandbox supports
    const capabilities = context.sandbox.capabilities;
    const effectiveToolKeys = filterToolsByCapabilities(config.toolKeys, capabilities);

    // Prompt assembly
    const instructions = await promptRegistry.resolve(
      {
        context,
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
      modelId: config.modelId,
      maxSteps: config.maxSteps,
      toolCount: Object.keys(tools).length,
      coreToolCount: Object.keys(coreTools).length,
      mcpToolCount: config.mcpTools ? Object.keys(config.mcpTools).length : 0,
      effectiveToolKeys: effectiveToolKeys.length,
      stopConditions: config.stopConditions.length,
    });

    return new ToolLoopAgent({
      id: context.taskId,
      model,
      instructions,
      tools,
      stopWhen: config.stopConditions,
      prepareStep: config.prepareStep,
      experimental_context: context,
      providerOptions: config.providerOptions,
    });
  },
};
