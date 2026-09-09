/**
 * Task tool — subagent spawning.
 *
 * Reads SubagentDefinition[] from context (resolved by business layer),
 * then calls agentLoop() with kind: "subagent" to build + stream the
 * subagent. Each subagent gets a fresh RuntimeContext (compaction state and
 * tools isolated) but SHARES the parent's sandbox + workspace 1:1 — same model
 * as Agent Team members. No chroot / per-subagent subdirectory: deliverables the
 * subagent writes are directly readable by the parent at their real path, no
 * translation hop. Coordination is by filename (concurrent subagents must pick
 * distinct output names — the accepted trade-off for a flat, simple workspace).
 *
 * Output is sourced from the subagent's `complete` tool call (the stop tool);
 * its artifact paths are already real workspace paths.
 */

import { readUIMessageStream, toUIMessageStream, zodSchema, type LanguageModelUsage, type UIMessageChunk } from "ai";
import { z } from "zod";

import { DataPartEvent, type AppMessagePart } from "@aibuddy/common";
import { TOOL_NAME_COMPLETE } from "@aibuddy/common/ai/constants";
import type { Artifact, CompleteOutput, SkippedPath } from "@aibuddy/common/tools/complete.tool";
import { taskBaseConfig, type TaskOutput } from "@aibuddy/common/tools/task.tool";
import { createModel, usesAnthropicProtocol } from "@aibuddy/ai";
import { compacted, defineTool } from "@aibuddy/tool";
import type { KnowledgeAccess, ServerToolConfig, SubagentDefinition } from "@aibuddy/tool";

import { runAgentLoop } from "../agent-loop";
import { buildDelegationBrief, buildKickoffMessage } from "../agent-setup";
import { runtimeContextSchema } from "../context";
import { buildAgentInstructions } from "../prompts/agent-instructions";
import { TASK_INSTRUCTIONS } from "../prompts/task-instructions";
import { emitHeartbeatsUntil } from "./tool-heartbeat";

// INSTRUCTIONS — system-prompt segment: invariants + boundaries only.
// Operational how-to (lifecycle, parallelization, BAD/GOOD examples,
// input field semantics) lives in TASK_TOOL_DESCRIPTION below, which the
// model reads at tool-selection time.
const TASK_TOOL_INSTRUCTIONS = `### Delegation: \`task\`

\`task\` spawns short-lived subagents. A subagent sees only what you write in the delegation — no conversation history,
no questions back to you. It shares your workspace and returns one artifact set via \`complete\`; the files it delivers are
at real paths you can \`read_file\` directly. You cannot reach it mid-flight.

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
- \`output_language\` (optional): the language the deliverables and summary must be in — set it to the language you are
  serving the user in. The subagent has no conversation history and cannot otherwise know it, so a technical brief in
  English still delivers in the user's language. Omit only when the brief is already unambiguously in that language.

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

export const taskServerConfig: ServerToolConfig<
  typeof taskInputSchema,
  TaskOutput,
  { knowledgeService?: KnowledgeAccess; subagentDefs?: SubagentDefinition[] }
> = {
  ...taskBaseConfig,

  instructions: async (deps) => {
    const definitions = deps.subagentDefs ?? [];
    if (definitions.length === 0) return "";

    const descriptions = definitions.map((d) => `- "${d.type}": ${d.description}`).join("\n");
    return `${TASK_TOOL_INSTRUCTIONS}\n\nAvailable agent types:\n${descriptions}`;
  },

  createTools: async (deps) => {
    const definitions = deps.subagentDefs ?? [];
    if (definitions.length === 0) return {};

    // 生成子 agent 所需的注入服务在**构造期**从 deps 闭包捕获(不再经运行期 context.toolDeps 拿) ——
    // 这样工具运行期看到的 ToolContext 只装每轮状态,注入的服务不从 context 漏出。
    const { knowledgeService } = deps;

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
      output_language: z
        .string()
        .optional()
        .describe(
          "Language for all user-facing deliverables and the final summary (e.g. 'Chinese', 'English'). Set this to the language you are conversing with the user in — the subagent has no conversation history and cannot infer it. Omit only when the brief above is already unambiguously in that language.",
        ),
    });

    const taskTool = defineTool({
      description: TASK_TOOL_DESCRIPTION,
      inputSchema: zodSchema(dynamicTaskInputSchema),
      execute: async function* (
        { subagent_type, description, prompt, output_language },
        { abortSignal, toolCallId, context },
      ): AsyncGenerator<TaskOutput> {
        const def = definitions.find((d) => d.type === subagent_type);
        if (!def) {
          const available = definitions.map((d) => d.type).join(", ");
          throw new Error(`Unknown subagent type "${subagent_type}". Available: ${available}`);
        }

        // The subagent shares the parent's workspace 1:1 (no chroot / subdirectory
        // isolation) — same model as Agent Team members. Deliverables written by
        // the subagent are directly readable by the parent at their real path, with
        // no translation hop. Coordination is by filename: the task prompt should
        // name the expected output files (concurrent subagents must use distinct
        // names to avoid clobbering — the accepted trade-off for a flat workspace).
        const runtimeContext = runtimeContextSchema.parse({
          taskId: context.taskId,
          userId: context.userId,
          sandbox: context.sandbox,
          workspace: context.workspace,
          timezone: context.timezone,
        });

        const startedAt = Date.now();
        let status: "completed" | "error" | "aborted" = "completed";

        try {
          const { agentStream } = await runAgentLoop({
            context: runtimeContext,
            config: {
              model: def.model,
              maxSteps: def.maxSteps,
              toolKeys: def.toolKeys,
              stopConditions: def.stopConditions,
              reasoningProtocol: usesAnthropicProtocol(def.model.id) ? "anthropic" : "other",
            },
            models: {
              execution: createModel(def.model.id),
              compaction: createModel(def.compactionModel.id),
            },
            input: {
              kind: "subagent",
              // The subagent boundary severs conversation history — the only language signal
              // it has is this brief. When the parent pins `output_language`, append it as an
              // explicit brief directive so the subagent's "switch only if the brief asks" rule
              // (base-instructions) fires, decoupling deliverable language from brief language.
              messages: [buildKickoffMessage({ id: toolCallId, text: buildDelegationBrief(prompt, output_language) })],
              instructions: buildAgentInstructions(TASK_INSTRUCTIONS, def.instructions),
            },
            // subagent 的稳定 turn id = toolCallId(同 kickoff 消息 id)。隔离路径无 snapshotRepo → 位置戳丢弃,无害。
            assistantId: toolCallId,
            control: { abortSignal },
            // Subagent tool-build services (construction-time) — captured at parent
            // construction; passed here instead of riding the child runtime context.
            // knowledgeService is the task-scoped instance, so the knowledge subagent
            // only ever sees the documents attached to this task.
            toolServices: { knowledgeService },
          });

          // The subagent IS a full agent, so its execution is a standard UIMessage — not a
          // stripped step list. We `tee()` its UI chunk stream into two independent readers:
          //
          //   • FORWARD — relays each raw UIMessageChunk to the client via writeTransient
          //     (plane B) for the LIVE panel. Incremental + light; the client assembles these
          //     buffered chunks into parts with `readUIMessageStream` for rendering. Plane B
          //     does NOT reset the parent's chunkMs timer, hence the plane-A heartbeat below.
          //   • ASSEMBLE — runs `readUIMessageStream` to build the subagent's complete
          //     UIMessage. Its final `parts` are persisted (non-transient) as a
          //     `data-subagent-trace` part so the panel renders the SAME standard message
          //     after a reload, with the SAME MessageBody renderer the chat uses.
          //
          // `toModelMessages` strips all `data-*` parts, so this whole trace — live and
          // persisted — never enters the parent agent's model context.
          const uiStream = toUIMessageStream({ stream: agentStream.stream });
          // `toUIMessageStream` returns a ReadableStream that IS async-iterable at runtime (Node 22+);
          // the cast bridges the DOM-lib `ReadableStream` type, which omits `Symbol.asyncIterator`.
          const [forwardStream, assembleStream] = (uiStream as unknown as ReadableStream<UIMessageChunk>).tee();

          const forward = (async () => {
            for await (const part of forwardStream as unknown as AsyncIterable<UIMessageChunk>) {
              context.writeTransient(DataPartEvent.TOOL_STREAM, {
                toolCallId,
                chunk: { kind: "agent", type: "step", data: part },
              });
            }
          })();

          let assembledParts: AppMessagePart[] = [];
          const assemble = (async () => {
            for await (const msg of readUIMessageStream({
              stream: assembleStream as unknown as ReadableStream<UIMessageChunk>,
            })) {
              assembledParts = msg.parts as AppMessagePart[];
            }
          })();

          const consume = Promise.all([forward, assemble]);
          // Plane-A heartbeat: empty snapshots re-arm chunkMs while the subagent streams. Discarded
          // from model context (only the final yield below reaches the parent) → payload is throwaway.
          yield* emitHeartbeatsUntil(consume, () => ({ summary: "", artifacts: [], status: "completed", steps: 0 }));
          await consume; // rethrows if stream consumption failed → outer catch

          // Persist the assembled UIMessage parts (non-transient) so the "view execution"
          // panel renders the standard message after a reload. UI-only — stripped from model input.
          if (assembledParts.length > 0) {
            context.write(DataPartEvent.SUBAGENT_TRACE, { toolCallId, parts: assembledParts });
          }

          // Collect results + usage after stream completes
          const fallbackText = await agentStream.text;
          const totalUsage = await agentStream.usage;
          const steps = await agentStream.steps;

          // v7 的 stream 在 abort 后是「优雅 close」而非 reject —— 仅在零步完成时才 reject 结果 promise。
          // 所以被 taskMs / stepMs / 父级 abort 中途掐断、且已完成 ≥1 步时,上面的 for-await 与 .text/.steps 都正常 resolve,不会进 catch。
          // 这里显式补一刀:signal 已 abort 就标记 aborted,避免把被截断的部分结果当成 completed 报给父 agent(300s 超时命中的正是此路径)。
          if (abortSignal?.aborted) {
            status = "aborted";
          }

          context.subagentRecords.push({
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

          // Shared workspace — the subagent already wrote to real paths, so the
          // complete tool's artifact / skipped paths need no translation.
          const artifacts: Artifact[] = completeOutput?.artifacts ?? [];
          const skipped: SkippedPath[] | undefined = completeOutput?.skipped;

          yield {
            summary: completeSummary ?? fallbackText,
            artifacts,
            ...(skipped && skipped.length > 0 && { skipped }),
            status,
            steps: steps.length,
          };
          return;
        } catch (error) {
          status = abortSignal?.aborted ? "aborted" : "error";

          context.subagentRecords.push({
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

    return { [taskBaseConfig.name]: taskTool };
  },

  // Task output is mostly metadata + path pointers, but the artifacts list
  // can grow. Compaction keeps only path + role-essential fields so the
  // parent agent can still re-read files on demand.
  compact: ({ output }) =>
    compacted({
      output: {
        summary: output.summary,
        status: output.status,
        artifacts: output.artifacts.map((a) => ({ path: a.path, size: a.size, fsType: a.fsType })),
        ...(output.skipped && output.skipped.length > 0 && { skipped: output.skipped }),
      },
    }),
};
