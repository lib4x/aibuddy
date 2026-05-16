import { ToolLoopAgent } from "ai";

import { createModel } from "./model";
import { promptRegistry } from "./prompt-registry";
import { toolRegistry } from "./tools";
import type { CreateAgentParams } from "./types";

/**
 * Build a `ToolLoopAgent` from fully-resolved params.
 *
 * Pure mechanism: receives policy decisions (model / tools / stop conditions)
 * from the business layer and assembles the agent. Makes no policy decisions
 * of its own.
 *
 * Three distinct consumers wrap this primitive:
 * - `runAgentRound` (agent-round.ts) — main conversation with three-layer
 *   compaction + checkpoint lifecycle
 * - `task` tool (tools/task.tool.ts) — ephemeral subagent with a single
 *   user-prompt message, chrooted sandbox, no compaction
 * - `TeamExecutionService` (services/team/team-execution.ts) — team member with
 *   custom prepareStep, no compaction
 *
 * The business layer is responsible for:
 * - Model selection (modelId is required)
 * - Tool selection (toolKeys is required)
 * - Stop conditions (stopConditions is required)
 * - Max steps (maxSteps is required)
 * - Provider options (providerOptions is optional)
 */
export async function createAgent(config: CreateAgentParams): Promise<ToolLoopAgent> {
  const { context } = config;
  const log = config.logger.child({ module: "create-agent" });
  const model = createModel(config.modelId, config.providerKey);

  // Capability filtering — narrow toolKeys to what sandbox supports
  const capabilities = context.sandbox.capabilities;
  const effectiveToolKeys = toolRegistry.filterByCapabilities(config.toolKeys, capabilities);

  // Expose effective tool keys for downstream consumers (e.g. skill gating in
  // view-skill.tool.ts). Mutating ctx is intentional — the schema's `transform`
  // step keeps method bindings to the same data object.
  context.toolKeys = effectiveToolKeys;

  // Prompt assembly
  const instructions = await promptRegistry.resolve(
    {
      context,
      toolKeys: effectiveToolKeys,
      memory: config.memory,
      agentInstructions: config.agentInstructions,
      kind: config.kind,
    },
    model,
  );

  // Load tool instances + merge MCP tools
  const coreTools = await toolRegistry.resolveTools(effectiveToolKeys, context, capabilities);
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
}
