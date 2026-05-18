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

import { DataPartEvent, type ZapvolMessage } from "@zapvol/common";
import { TOOL_NAME_COMPLETE } from "@zapvol/common/ai/constants";
import type { Artifact, CompleteOutput, SkippedPath } from "@zapvol/common/tools/complete.tool";
import { taskBaseConfig, type TaskOutput } from "@zapvol/common/tools/task.tool";

import { createScopedSandbox } from "../../infra/sandbox";
import { noopLogger } from "../../logger";
import { zapvolContextSchema, type ZapvolContext } from "../context";
import { runAgentLoop } from "../run-agent-loop";
import type { ServerToolConfig } from "./types";

// INSTRUCTIONS — system-prompt segment: invariants + boundaries only.
// Operational how-to (lifecycle, parallelization, BAD/GOOD examples,
// input field semantics) lives in TASK_TOOL_DESCRIPTION below, which the
// model reads at tool-selection time.
const TASK_TOOL_INSTRUCTIONS = `### Delegation: \`task\`

\`task\` spawns short-lived subagents. A subagent sees only what you write in the delegation — no conversation history,
no questions back to you. It runs in its own chrooted workspace (\`.tasks/{toolCallId}/\`) and returns one artifact set
via \`complete\`. You cannot reach it mid-flight.

**Delegation prompts must be self-contained.** Pack file paths, line numbers, and the specific change you want. If you
catch yourself writing "based on prior results" / "synthesize the previous reports" / "use what the last agent found",
synthesis hasn't happened yet — do it in your thread first, then delegate the concrete next step.

**\`task\` is not interchangeable with \`write_todos\`** (your own sequential checkpoint list — one in_progress at a
time) **or \`team\`** (when available — persistent multi-member coordination with mid-flight mail). \`task\` is one-shot,
fire-and-forget, returns a single artifact set.`;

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

## Parallelization

Whenever you have independent subtasks — multi-angle review, parallel research, separate file edits — issue all of them
in the SAME turn. The runtime executes them concurrently. After each \`complete\` returns, read the artifacts and reason
about them in your own thread. Trigger words like "parallel", "并行", "concurrently", "同时", or N distinct angles on
the same subject all point at concurrent \`task\` calls (not at multiple \`write_todos\` in_progress items).

## Lifecycle

1. **Spawn** — Provide role, instructions, and expected output.
2. **Run** — The subagent completes the task autonomously.
3. **Deliver** — The subagent writes files and calls \`complete\` to deliver them.
4. **Reconcile** — Read the artifacts (or just the summary) and incorporate them into the main thread.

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

Examples:

- BAD: \`prompt: "Based on your findings, fix the auth bug"\` — assumes synthesis you haven't done.
- BAD: \`prompt: "Synthesize the three design reports into a final spec"\` — synthesis is your job, not another spawn's.
- GOOD: \`prompt: "Fix the null pointer at src/auth/validate.ts:42 — the user field on Session is undefined when sessions expire. Add a null check before user.id access; return 401 if null."\`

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
    const definitions = context.toolDeps.subagentDefs;
    if (definitions.length === 0) return "";

    const agentDescriptions = definitions.map((d) => `- "${d.type}": ${d.description}`).join("\n");
    return `${TASK_TOOL_INSTRUCTIONS}\n\nAvailable agent types:\n${agentDescriptions}`;
  },

  createTools: async (context: ZapvolContext) => {
    const definitions = context.toolDeps.subagentDefs;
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
          const available = ctx.toolDeps.subagentDefs.map((d) => d.type).join(", ");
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
          // dependencies are harmless. subagentDefs deliberately not propagated:
          // subagents do not spawn further subagents.
          toolDeps: {
            browserBridge: ctx.toolDeps.browserBridge,
            kanbanService: ctx.toolDeps.kanbanService,
          },
        });

        const startedAt = Date.now();
        let status: "completed" | "error" | "aborted" = "completed";

        // Synthetic kickoff UIMessage — subagent has no real user; metadata is
        // type-compliance ballast (stripped during UIMessage → ModelMessage conversion).
        const kickoffMessage: ZapvolMessage = {
          id: toolCallId,
          role: "user",
          parts: [{ type: "text", text: prompt }],
          metadata: {
            modelId: def.modelId,
            createdAt: startedAt,
            modelProvider: "platform",
            useMicrophone: false,
          },
        };

        try {
          // Run the subagent loop with compaction enabled — context-window OOM
          // protection is mandatory for long ReAct loops (browser subagent etc.).
          //
          // GC discipline: destructure ONLY agentStream out of the return value.
          // `stepUsages` (mutable array) and `captureCheckpoint` (closure over
          // stepCompactor + prevCheckpoint) are intentionally NOT bound to a local
          // — they go unreachable the moment runAgentLoop resolves. Subagent has
          // no cross-round state to persist, so captureCheckpoint is discarded.
          const { agentStream } = await runAgentLoop({
            context: subContext,
            config: {
              modelId: def.modelId,
              maxSteps: def.maxSteps,
              toolKeys: def.toolKeys,
              stopConditions: def.stopConditions,
              contextWindow: def.contextWindow,
              compactionModelId: def.compactionModelId,
              compactionFallbackModelId: def.compactionFallbackModelId,
            },
            messages: [kickoffMessage],
            extraInstructions: def.instructions,
            abortSignal,
            logger: noopLogger,
          });

          // Forward each UIMessageChunk to the client so the UI can render live progress
          const uiStream = agentStream.toUIMessageStream();
          for await (const part of uiStream) {
            ctx.writeTransient(DataPartEvent.TOOL_STREAM, {
              toolCallId,
              chunk: { kind: "agent", type: "step", data: part },
            });
          }

          // Collect results + usage after stream completes
          const fallbackText = await agentStream.text;
          const totalUsage = await agentStream.totalUsage;
          const steps = await agentStream.steps;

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
