import { ToolLoopAgent } from "ai";

import { createModel } from "./model";
import { promptRegistry } from "./prompt-registry";
import { toolRegistry } from "./tools";
import type { CreateAgentParams } from "./types";

/**
 * 把 fully-resolved params 装成 `ToolLoopAgent`。
 *
 * Pure factory:接收业务层的策略决策(model / tools / stop conditions),装配 agent。
 * 不做任何策略决策,**也不改入参 context**。
 *
 * 三个 consumer 包裹这个 primitive:
 * - `startAgentRound`(start-agent-round.ts)—— 主对话,带三层 compaction + checkpoint
 * - `task` tool(tools/task.tool.ts)—— 短命 subagent,chrooted sandbox,无 compaction
 * - `TeamExecutionService`(services/team/team-execution.ts)—— team member,自定义 prepareStep
 *
 * 返回 `effectiveToolKeys` 而不是写回 `context.toolKeys`,把"是否暴露 toolKeys 到下游"
 * 的决策权交给调用方。下游 skill gating(view-skill.tool.ts / user-activation.ts)依赖
 * `context.toolKeys`,调用方需要显式 `context.toolKeys = result.effectiveToolKeys` 写回。
 */
export interface CreateAgentResult {
  agent: ToolLoopAgent;
  /** Sandbox capability 过滤后的 toolKeys —— 调用方写回 `context.toolKeys` 暴露给下游。 */
  effectiveToolKeys: readonly string[];
}

export async function createAgent(config: CreateAgentParams): Promise<CreateAgentResult> {
  const { context } = config;
  const log = config.logger.child({ module: "create-agent" });
  const model = createModel(config.modelId, config.providerKey);

  // Capability filtering — narrow toolKeys to what sandbox supports
  const capabilities = context.sandbox.capabilities;
  const effectiveToolKeys = toolRegistry.filterByCapabilities(config.toolKeys, capabilities);

  // Prompt assembly
  const instructions = await promptRegistry.build(
    {
      context,
      toolKeys: effectiveToolKeys,
      memory: config.memory,
      extraInstructions: config.extraInstructions,
      kind: config.kind,
    },
    model,
  );

  // Load tool instances + merge MCP tools
  const coreTools = await toolRegistry.instantiateTools(effectiveToolKeys, context, capabilities);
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

  const agent = new ToolLoopAgent({
    id: context.taskId,
    model,
    instructions,
    tools,
    stopWhen: config.stopConditions,
    prepareStep: config.prepareStep,
    experimental_context: context,
    providerOptions: config.providerOptions,
  });

  return { agent, effectiveToolKeys };
}
