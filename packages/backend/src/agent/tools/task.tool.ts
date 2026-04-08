/**
 * Task tool — subagent spawning.
 *
 * Reads SubagentDefinition[] from context (resolved by business layer),
 * then calls agentFactory.create() directly to construct subagents.
 */

import { tool, zodSchema, type LanguageModelUsage } from "ai";
import { z } from "zod";

import { DataPartEvent } from "@zapvol/common";
import type { ServerToolConfig } from "@zapvol/common";
import { taskBaseConfig, type TaskOutput } from "@zapvol/common/tools/task.tool";

import { noopLogger } from "../../logger";
import { agentFactory } from "../agent-factory";
import { zapvolContextSchema, type ZapvolContext } from "../context";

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

## Input Format

\`\`\`json
{
  "subagent_type": "general",
  "description": "Research the environmental impact of solar energy",
  "instructions": "Focus on recent studies from 2020-2024."
}
\`\`\`

## Available Agent Types

The available agent types and their descriptions are dynamically provided based on your configuration.
Use the subagent_type parameter to select which agent type to use.`;

// Placeholder schemas for base config type; actual schemas is dynamic per-context
const taskInputSchema = z.object({
  subagent_type: z.string(),
  description: z.string(),
  instructions: z.string().optional(),
});

export const taskServerConfig: ServerToolConfig<typeof taskInputSchema, TaskOutput> = {
  ...taskBaseConfig,

  prompt: async (context: ZapvolContext) => {
    const definitions = context.subagentDefs;
    if (definitions.length === 0) return "";

    const agentDescriptions = definitions.map((d) => `- "${d.type}": ${d.description}`).join("\n");
    return `${TASK_TOOL_PROMPT}\n\nAvailable agent types:\n${agentDescriptions}`;
  },

  createTools: async (context: ZapvolContext) => {
    const definitions = context.subagentDefs;
    if (definitions.length === 0) return {};

    const agentTypes = definitions.map((d) => d.type);
    const descriptions = definitions.map((d) => `- "${d.type}": ${d.description}`).join("\n");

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
        const ctx = experimental_context as ZapvolContext;

        const def = ctx.getSubagentDef(subagent_type);
        if (!def) {
          const available = ctx.subagentDefs.map((d) => d.type).join(", ");
          throw new Error(`Unknown subagent type "${subagent_type}". Available: ${available}`);
        }

        // Create isolated context — inherits environment, not runtime state
        const subContext = zapvolContextSchema.parse({
          taskId: ctx.taskId,
          userId: ctx.userId,
          sandbox: ctx.sandbox,
          workspace: ctx.workspace,
          timezone: ctx.timezone,
        });

        // Build subagent via agentFactory
        const subagent = await agentFactory.create({
          type: def.type,
          modelId: def.modelId,
          maxSteps: def.maxSteps,
          stopConditions: def.stopConditions,
          toolKeys: [...def.toolKeys],
          agentInstructions: def.instructions,
          context: subContext,
          logger: noopLogger,
        });

        const taskMessage = instructions ? `${description}\n\nAdditional Instructions:\n${instructions}` : description;
        const startedAt = Date.now();
        let status: "completed" | "error" | "aborted" = "completed";

        try {
          const stream = await subagent.stream({
            messages: [{ role: "user", content: taskMessage }],
            abortSignal,
          });

          // Forward each UIMessageChunk to the client so the UI can render live progress
          const uiStream = stream.toUIMessageStream();
          for await (const part of uiStream) {
            ctx.writeTransient(DataPartEvent.TOOL_STREAM, {
              toolCallId,
              chunk: { kind: "agent", type: "step", data: part },
            });
          }

          // Collect results + usage after stream completes
          const text = await stream.text;
          const totalUsage = await stream.totalUsage;
          const steps = await stream.steps;

          ctx.subagentExecutions.push({
            def,
            toolCallId,
            description,
            steps: steps.length,
            usage: totalUsage,
            status,
            startedAt,
            completedAt: Date.now(),
          });

          return { result: text };
        } catch (error) {
          status = abortSignal?.aborted ? "aborted" : "error";

          ctx.subagentExecutions.push({
            def,
            toolCallId,
            description,
            steps: 0,
            usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 } as LanguageModelUsage,
            status,
            startedAt,
            completedAt: Date.now(),
          });

          throw error;
        }
      },
    });

    return { [taskBaseConfig.name]: t };
  },
};
