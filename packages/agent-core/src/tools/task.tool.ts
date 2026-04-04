/**
 * Task tool — subagent spawning.
 * Ported from myna's task.tool.ts.
 */

import { tool, zodSchema } from "ai";
import { z } from "zod";

import { DataPartEvent } from "@zapvol/common";
import type { ServerToolConfig } from "@zapvol/common";
import { taskBaseConfig, type TaskOutput } from "@zapvol/common/tools/task.tool";

import { agentFactory } from "../agent-factory";
import { getActiveAgentConfigs, getAgentConfigByType } from "../agents";
import type { ZapvolContext } from "../context";
import { noopLogger } from "../logger";

const TASK_TOOL_PROMPT = `Launch an ephemeral subagent to handle complex, multistep independent tasks with isolated context windows.

## When to Use

- When a task is complex and multi-step, and can be fully delegated in isolation
- When a task is independent of other tasks and can run in parallel
- When a task requires focused reasoning or heavy token/context usage
- When sandboxing improves reliability (code execution, structured searches)
- When you only care about the output, not the intermediate steps

## When NOT to Use

- If you need to see the intermediate reasoning or steps
- If the task is trivial (a few tool calls or simple lookup)
- If delegating does not reduce token usage or complexity
- If splitting would add latency without benefit

## Subagent Lifecycle

1. **Spawn** → Provide clear role and instructions for the task
2. **Run** → The subagent completes the task autonomously
3. **Return** → The subagent provides a single structured result
4. **Reconcile** → Incorporate or synthesize the result into the main thread

## Usage Notes

1. Launch multiple agents concurrently whenever possible to maximize performance
2. The result returned by the agent is not visible to the user - you must summarize it
3. Each agent invocation is stateless - provide complete instructions
4. The agent's outputs should generally be trusted
5. Clearly tell the agent what type of work to do (content creation, analysis, research)

## Example Usage

**Example 1:** Parallel Research

\`\`\`
User: "Research the accomplishments of Lebron James, Michael Jordan, and Kobe Bryant"
Assistant: *Launches 3 tasks in parallel to research each player*
Assistant: *Synthesizes the results and responds to user*
\`\`\`

**Example 2:** Complex Analysis

\`\`\`
User: "Analyze this large code repository for security vulnerabilities"
Assistant: *Launches a single task to analyze the repository*
Assistant: *Receives report and integrates results into summary*
\`\`\`

**Example 3:** Independent Subtasks

\`\`\`
User: "Schedule two meetings and prepare agendas for each"
Assistant: *Launches 2 tasks in parallel to prepare agendas*
Assistant: *Returns final schedules and agendas*
\`\`\`

## Input Format

\`\`\`json
{
  "subagent_type": "general-purpose",
  "description": "Research the environmental impact of solar energy and provide a comprehensive summary",
  "instructions": "Focus on recent studies from 2020-2024. Include both benefits and drawbacks."
}
\`\`\`

## Available Agent Types

The available agent types and their descriptions are dynamically provided based on your configuration.
Use the subagent_type parameter to select which agent type to use.`;

const TASK_TOOL_PROMPT_ULTRA_PREFIX = `IMPORTANT: Always launch multiple tasks in parallel when subtasks are independent — this is the primary performance lever for complex work.

`;

// Use a placeholder schema for the base config type; actual schema is dynamic
const taskInputSchema = z.object({
  subagent_type: z.string(),
  description: z.string(),
  instructions: z.string().optional(),
});

export const taskServerConfig: ServerToolConfig<typeof taskInputSchema, TaskOutput> = {
  ...taskBaseConfig,
  prompt: async (context) => {
    const agents = getActiveAgentConfigs();
    const agentDescriptions = agents.map((agent) => `- "${agent.agentType}": ${agent.description}`).join("\n");
    const base = `${TASK_TOOL_PROMPT}\n\nAvailable agent types:\n${agentDescriptions}`;

    if (context.tier === "ultra") return TASK_TOOL_PROMPT_ULTRA_PREFIX + base;
    return base;
  },
  createTools: async () => {
    const agents = getActiveAgentConfigs();
    const agentTypes = agents.map((agent) => agent.agentType);

    if (agentTypes.length === 0) {
      throw new Error("No active agents available for task tool registration");
    }

    const descriptions = agents.map((agent) => `- "${agent.agentType}": ${agent.description}`).join("\n");

    const dynamicTaskInputSchema = z.object({
      subagent_type: z
        .enum(agentTypes as [string, ...string[]])
        .describe(`The type of subagent to spawn. Available types:\n${descriptions}`),
      description: z.string().describe("A clear, unambiguous task description that can be fully delegated"),
      instructions: z.string().optional().describe("Optional additional instructions or constraints for the subagent"),
    });

    const t = tool({
      description: "Delegate a subtask to a specialized agent",
      inputSchema: zodSchema(dynamicTaskInputSchema),
      execute: async (
        {
          subagent_type,
          description,
          instructions,
        }: { subagent_type: string; description: string; instructions?: string },
        { abortSignal, experimental_context, toolCallId },
      ) => {
        const context = experimental_context as ZapvolContext | undefined;

        if (!context) {
          throw new Error("TaskTool requires ZapvolContext in experimental_context");
        }

        if (!context.writer) {
          throw new Error("TaskTool requires a writer in ZapvolContext");
        }

        const agentConfig = getAgentConfigByType(subagent_type);
        if (!agentConfig) {
          const availableTypes = getActiveAgentConfigs()
            .map((a) => a.agentType)
            .join(", ");
          throw new Error(`Agent type "${subagent_type}" not found. Available types: ${availableTypes}`);
        }

        const subagent = await agentFactory.create({
          type: agentConfig.agentType,
          tier: context.tier,
          context,
          logger: noopLogger,
        });

        const taskMessage = instructions ? `${description}\n\nAdditional Instructions:\n${instructions}` : description;

        const stream = await subagent.stream({
          messages: [{ role: "user", content: taskMessage }],
          abortSignal: abortSignal,
        });

        // Forward each UIMessageChunk to the client so the UI can render live progress.
        const uiStream = stream.toUIMessageStream();
        for await (const part of uiStream) {
          context.writeTransient(DataPartEvent.TOOL_STREAM, {
            toolCallId,
            chunk: { kind: "agent", type: "step", data: part },
          });
        }

        return {};
      },
    });
    return { [taskBaseConfig.name]: t };
  },
};
