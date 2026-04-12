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

const TASK_TOOL_PROMPT = `### Delegation: \`task\`

You have access to a \`task\` tool to launch short-lived subagents. They are ephemeral — each lives only for the duration
of its task and returns a single result.

#### Subagent isolation

A subagent can only see what you write in the delegation. It has no access to the conversation history and cannot ask the
user questions. The quality of your instructions directly determines the quality of the result.

#### Subagent lifecycle

1. **Spawn** — Provide role, instructions, and expected output
2. **Run** — The subagent completes the task autonomously
3. **Return** — The subagent provides a single structured result
4. **Reconcile** — Incorporate or synthesize the result into the main thread

#### Parallelization

Whenever you have independent steps — whether tool calls or subagent tasks — run them in parallel. This saves significant
time for the user.`;

const TASK_TOOL_DESCRIPTION = `Delegate a subtask to a specialized subagent that runs autonomously and returns a single result.

## When to Use

- The task is complex, multi-step, and can be fully described in isolation
- The task is independent and can run in parallel with other work
- The task requires heavy reasoning or context that would bloat the orchestrator thread
- Sandboxing improves reliability (e.g. code execution, structured search, data formatting)

## When NOT to Use

- The task is trivial (a few tool calls or a simple lookup)
- Delegating does not reduce token usage, complexity, or context switching
- Splitting would add latency without benefit

## How to Write a Good Delegation

- **Goal**: What exactly needs to be accomplished? Be specific, not "look into X"
- **Background**: All facts, constraints, and context the subagent needs — if it's not in your instructions, it doesn't exist for the subagent
- **Output format**: What should the result look like? (markdown table, bullet summary, code file, structured analysis)
- **Scope boundaries**: What to include and what to skip — prevent the subagent from going too broad or too narrow

## Examples

Good — clear goal, complete context, explicit output format:
\`\`\`json
{
  "subagent_type": "general",
  "description": "Analyze the pricing pages of Notion, Coda, and Slite. For each, extract: tier names, prices, key feature differences, and free tier limitations.",
  "instructions": "Output a markdown comparison table. Include a summary row highlighting the best value for teams of 10-50 people."
}
\`\`\`

Bad — vague goal, relies on conversation context, no output format:
\`\`\`json
{
  "subagent_type": "general",
  "description": "Help me continue the analysis we started earlier and check if those competitors are worth it"
}
\`\`\`
Fails: "we started earlier" (no history), "those competitors" (undefined), "worth it" (no criteria), no output format.`;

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
      description: TASK_TOOL_DESCRIPTION,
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
