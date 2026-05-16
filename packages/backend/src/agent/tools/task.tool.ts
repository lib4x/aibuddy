/**
 * Task tool — subagent spawning.
 *
 * Reads SubagentDefinition[] from context (resolved by business layer),
 * then calls createAgent() directly to construct subagents.
 *
 * Each subagent runs inside a `createScopedSandbox` chrooted to
 * `.tasks/{toolCallId}/`. It cannot read or write outside that scope,
 * but the parent agent retains the real sandbox and can read whatever
 * the subagent produced.
 *
 * Output is sourced from the subagent's `complete` tool call (the stop
 * tool). Artifacts collected by complete are translated from the
 * subagent's chrooted view back to absolute paths in the parent
 * workspace, so the parent agent can read them directly.
 */

import path from "path";
import { tool, zodSchema, type LanguageModelUsage } from "ai";
import { z } from "zod";

import { DataPartEvent } from "@zapvol/common";
import { TOOL_NAME_COMPLETE } from "@zapvol/common/ai/constants";
import type { Artifact, CompleteOutput, SkippedPath } from "@zapvol/common/tools/complete.tool";
import { taskBaseConfig, type TaskOutput } from "@zapvol/common/tools/task.tool";

import { createScopedSandbox } from "../../infra/sandbox";
import { noopLogger } from "../../logger";
import { zapvolContextSchema, type ZapvolContext } from "../context";
import { createAgent } from "../create-agent";
import type { ServerToolConfig } from "./types";

const TASK_TOOL_INSTRUCTIONS = `### Delegation: \`task\`

You have access to a \`task\` tool to launch short-lived subagents. They are ephemeral — each lives only for the duration
of its task and returns a single result.

#### Subagent isolation

A subagent can only see what you write in the delegation. It has no access to the conversation history and cannot ask the
user questions. The quality of your instructions directly determines the quality of the result.

A subagent runs inside its own chrooted workspace (\`.tasks/{toolCallId}/\` under your real workspace). It cannot read or
write outside this scope. You CAN read its output directly using the \`path\` returned in each artifact.

#### Subagent lifecycle

1. **Spawn** — Provide role, instructions, and expected output
2. **Run** — The subagent completes the task autonomously
3. **Deliver** — The subagent writes files and calls \`complete\` to deliver them
4. **Reconcile** — Read the artifacts (or just the summary) and incorporate them into the main thread

#### Parallelization

Whenever you have independent steps — whether tool calls or subagent tasks — run them in parallel. This saves significant
time for the user.`;

const TASK_TOOL_DESCRIPTION = `Delegate a subtask to a specialized subagent that runs autonomously and delivers files via the \`complete\` tool.

## When to Use

- The task is complex, multi-step, and can be fully described in isolation
- The task is independent and can run in parallel with other work
- The task requires heavy reasoning or context that would bloat the orchestrator thread
- Sandboxing improves reliability (e.g. code execution, structured search, data formatting)

## When NOT to Use

- The task is trivial (a few tool calls or a simple lookup)
- Delegating does not reduce token usage, complexity, or context switching
- Splitting would add latency without benefit

## Inputs

- \`subagent_type\`: which specialized subagent to spawn (see "Available agent types")
- \`description\`: a short 3-7 word label for UI/logs (e.g. "Pricing comparison report")
- \`prompt\`: the full self-contained delegation. Quality of the prompt determines quality of the result.

## How to Write a Good Prompt

The subagent has **no conversation history** and **cannot ask you questions** — your prompt must include everything it needs:

- **Goal**: What exactly needs to be accomplished? Be specific, not "look into X"
- **Background**: All facts, constraints, and context the subagent needs — if it's not in the prompt, it doesn't exist for the subagent
- **Output format**: What files should the subagent deliver? Names, formats, structure (the subagent will deliver via \`complete\` with file paths)
- **Scope boundaries**: What to include and what to skip — prevent going too broad or too narrow

## Output

Returns a structured result with:
- \`summary\`: short description of what was delivered
- \`artifacts\`: list of files produced (each with absolute path you can \`read_file\`)
- \`skipped\`: any files the subagent claimed but failed validation`;

// Placeholder schemas for base config type; actual schemas is dynamic per-context
const taskInputSchema = z.object({
  subagent_type: z.string(),
  description: z.string(),
  prompt: z.string(),
});

/**
 * Translate a subagent-view path (rooted at the chroot) back to the
 * parent workspace's absolute path. e.g. "/output/foo.md" →
 * "/workspace/.tasks/abc/output/foo.md".
 */
function makePathTranslator(parentWorkspace: string, scopePrefix: string) {
  const scopeRoot = path.normalize(path.join(parentWorkspace, scopePrefix));
  return (subPath: string): string => {
    if (!subPath?.trim()) return scopeRoot;
    const stripped = path.isAbsolute(subPath) ? subPath.replace(/^[/\\]+/, "") : subPath;
    return path.normalize(path.join(scopeRoot, stripped));
  };
}

interface CompleteCallResult {
  summary?: string;
  output?: CompleteOutput;
}

/**
 * Walk stream.steps to find the final `complete` tool invocation.
 * Returns the input summary and the validated output produced by the
 * complete tool. Both may be undefined if the subagent never called
 * complete (e.g. errored or aborted before delivery).
 */
function extractCompleteCall(
  steps: Array<{ toolCalls?: Array<unknown>; toolResults?: Array<unknown> }>,
): CompleteCallResult {
  let summary: string | undefined;
  let output: CompleteOutput | undefined;

  for (const step of steps) {
    for (const call of (step.toolCalls ?? []) as Array<{ toolName?: string; input?: unknown }>) {
      if (call.toolName === TOOL_NAME_COMPLETE) {
        const input = call.input as { summary?: string } | undefined;
        if (input?.summary) summary = input.summary;
      }
    }
    for (const result of (step.toolResults ?? []) as Array<{ toolName?: string; output?: unknown }>) {
      if (result.toolName === TOOL_NAME_COMPLETE) {
        output = result.output as CompleteOutput;
      }
    }
  }

  return { summary, output };
}

export const taskServerConfig: ServerToolConfig<typeof taskInputSchema, TaskOutput> = {
  ...taskBaseConfig,

  prompt: async (context: ZapvolContext) => {
    const definitions = context.subagentDefs;
    if (definitions.length === 0) return "";

    const agentDescriptions = definitions.map((d) => `- "${d.type}": ${d.description}`).join("\n");
    return `${TASK_TOOL_INSTRUCTIONS}\n\nAvailable agent types:\n${agentDescriptions}`;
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
      description: z.string().max(80).describe("Short label (3-7 words) for UI display and logs. Not the task itself."),
      prompt: z
        .string()
        .describe(
          "Self-contained task delegation. Must include goal, all required context (subagent has no conversation history), expected output / file deliverables, and scope boundaries.",
        ),
    });

    const t = tool({
      description: TASK_TOOL_DESCRIPTION,
      inputSchema: zodSchema(dynamicTaskInputSchema),
      execute: async (
        { subagent_type, description, prompt }: { subagent_type: string; description: string; prompt: string },
        { abortSignal, experimental_context, toolCallId },
      ): Promise<TaskOutput> => {
        const ctx = experimental_context as ZapvolContext;

        const def = ctx.getSubagentDef(subagent_type);
        if (!def) {
          const available = ctx.subagentDefs.map((d) => d.type).join(", ");
          throw new Error(`Unknown subagent type "${subagent_type}". Available: ${available}`);
        }

        // Chroot the subagent into its own .tasks/{toolCallId}/ directory.
        // The subagent sees `/` as its workspace root; all reads/writes are
        // silently rerooted. The parent retains ctx.sandbox (real root).
        const scopePrefix = path.posix.join(".tasks", toolCallId);
        const scopedSandbox = createScopedSandbox(ctx.sandbox, scopePrefix);
        const translateToReal = makePathTranslator(ctx.sandbox.workspace, scopePrefix);

        const subContext = zapvolContextSchema.parse({
          taskId: ctx.taskId,
          userId: ctx.userId,
          sandbox: scopedSandbox,
          workspace: scopedSandbox.workspace,
          timezone: ctx.timezone,
          // Propagate per-user bridges + services so built-in subagents (e.g.
          // the browser subagent) can use tools that depend on them. For
          // DB-defined agents whose toolKeys don't include these, the
          // dependencies are harmless.
          browserBridge: ctx.browserBridge,
          kanbanService: ctx.kanbanService,
        });

        // Build subagent — kind: "subagent" selects TASK_INSTRUCTIONS
        const subagent = await createAgent({
          type: def.type,
          kind: "subagent",
          modelId: def.modelId,
          maxSteps: def.maxSteps,
          stopConditions: def.stopConditions,
          toolKeys: [...def.toolKeys],
          agentInstructions: def.instructions,
          context: subContext,
          logger: noopLogger,
        });

        const taskMessage = prompt;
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
          const fallbackText = await stream.text;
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

          // Extract complete tool's input/output. complete is the stop tool,
          // so under normal completion the last invocation will be there.
          const { summary: completeSummary, output: completeOutput } = extractCompleteCall(steps);

          // Translate artifact / skipped paths from subagent (chrooted) view
          // back to parent workspace absolute paths.
          const artifacts: Artifact[] = (completeOutput?.artifacts ?? []).map((a) => ({
            ...a,
            path: translateToReal(a.path),
          }));
          const skipped: SkippedPath[] | undefined = completeOutput?.skipped?.map((s) => ({
            ...s,
            path: translateToReal(s.path),
          }));

          return {
            summary: completeSummary ?? fallbackText,
            artifacts,
            ...(skipped && skipped.length > 0 && { skipped }),
            status,
            steps: steps.length,
          };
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

  // Task output is mostly metadata + path pointers, but the artifacts list
  // can grow. Compaction keeps only path + role-essential fields so the
  // parent agent can still re-read files on demand.
  compact: (_toolName, _input, output) => ({
    output: {
      summary: output.summary,
      status: output.status,
      artifacts: output.artifacts.map((a) => ({ path: a.path, size: a.size, fsType: a.fsType })),
      ...(output.skipped && output.skipped.length > 0 && { skipped: output.skipped }),
    },
  }),
};
