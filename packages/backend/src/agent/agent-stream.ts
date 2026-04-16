import type { LanguageModel, StreamTextResult, TextStreamPart, ToolSet } from "ai";

import { AgentStateKey, DataPartEvent, type AssistantMetadata } from "@zapvol/common";

import { agentFactory } from "./agent-factory";
import { createStepCompactor, restoreMessages } from "./compaction";
import type { CompactionDeps } from "./compaction";
import type { ZapvolContext } from "./context";
import { applyCacheControl, createModel } from "./model";
import {
  EMPTY_COMPACTION_CHECKPOINT,
  type AgentRunParams,
  type CompactionCheckpoint,
  type StepUsageData,
  type UIStreamOptions,
} from "./types";

/** Default timeout values — used when business layer doesn't specify */
const DEFAULT_CHUNK_TIMEOUT_MS = 120_000;
const DEFAULT_STEP_TIMEOUT_MS = 300_000;

type StepCompactor = ReturnType<typeof createStepCompactor>;

/**
 * Module-level factory that returns a `captureCompactionCheckpoint` closure
 * capturing ONLY the two parameters passed in.
 *
 * Why module-level: if the closure were defined inline inside `runAgentStream`,
 * its lexical scope would pin every local in that function — `agentStream`
 * (heavy StreamTextResult + buffers), `messages`, `compactionMap`, `params`,
 * `agent`, etc. — for as long as any caller holds a reference to the closure.
 * Defining the closure at module scope guarantees the only reachable bindings
 * are the two function parameters; the heavy stream/params objects can be GC'd
 * the moment the orchestrator drops its `runResult` reference.
 */
function buildCheckpointCapture(
  planCompactedRounds: { summarized: number; dropped: number },
  stepCompactor: StepCompactor,
): () => CompactionCheckpoint {
  return () => ({
    compactedRounds: {
      summarized: planCompactedRounds.summarized + stepCompactor.roundCompactedCount,
      dropped: planCompactedRounds.dropped,
    },
    // Defensive copies — caller's snapshot is decoupled from any further
    // stepCompactor mutation, and mutation of the snapshot can't leak back.
    compactedToolIds: [...stepCompactor.compactedToolIds],
    compactedStageIds: [...stepCompactor.compactedStageIds],
  });
}

/**
 * Result of runAgentStream — consumed by both task orchestrator (SSE) and chat service (WS).
 *
 * Two distinct concerns:
 * - `agentStream` / `stepUsages`: streaming output, consumed during the active stream
 * - `captureCompactionCheckpoint()`: snapshot of three-layer compaction indices, called
 *   AFTER the stream fully drains (e.g. in onFinish). Returns a plain object so callers
 *   can release the runResult reference and let the underlying StreamTextResult +
 *   stepCompactor be GC'd.
 */
export interface AgentRunResult {
  agentStream: StreamTextResult<ToolSet, never>;
  stepUsages: StepUsageData[];
  /**
   * Snapshot the compaction state into a plain object.
   *
   * MUST be called AFTER the stream fully drains. The three indices describe Rn's
   * final compressed state and must be persisted together with contextTokens by
   * finalizeRound. Next round's restoreMessages uses them to eagerly restore
   * per-round so the initial state matches lastContextTokens.
   */
  captureCompactionCheckpoint(): CompactionCheckpoint;
}

/**
 * Build and execute an agent stream.
 *
 * Flow:
 * 1. restoreMessages — 三层压缩决策 + 跨轮次前置还原一次性完成
 *    round 层按 priorCompactedRounds 决策；raw round 内部调用 restoreRoundCompactions
 *    做 tool/stage 层还原 → 输出状态 ≡ Rn 末 LLM 看到的状态
 * 2. createStepCompactor — 构建运行时压缩器
 * 3. agentFactory.create — 构建 ToolLoopAgent（model + tools + prepareStep）
 * 4. agent.stream — 运行，prepareStep 每步做工具截断 + LLM 摘要
 */
export async function runAgentStream(params: AgentRunParams): Promise<AgentRunResult> {
  const { context, messages, abortSignal } = params;
  const compactionMap = params.compactionMap ?? new Map();
  const checkpoint = params.checkpoint ?? EMPTY_COMPACTION_CHECKPOINT;
  const log = params.logger.child({ module: "agent-stream" });

  // Build internal compaction deps from flat params + context
  const compactionDeps: CompactionDeps = {
    taskId: context.taskId,
    storage: params.compactionStorage ?? {
      async read(path: string) {
        try {
          return (await context.sandbox.readFile({ path })).content;
        } catch {
          return null;
        }
      },
      async write(path: string, content: string) {
        await context.sandbox.writeFile({ path, content, createDirs: true });
      },
    },
    createModel: (modelId: string) => createModel(modelId, params.providerKey),
    contextWindow: params.contextWindow,
    compactionModelId: params.compactionModelId,
    compactionFallbackModelId: params.compactionFallbackModelId,
    logger: params.logger,
  };

  context.writeTransient(DataPartEvent.AGENT_STATE, { text: AgentStateKey.AGENT_BUILDING, type: "progress" });

  // 1. 消息还原（三层前置压缩 + 还原一体化）：
  //    - round 层：按 checkpoint.compactedRounds 决定 raw/summary/dropped
  //    - tool / stage 层：buildResult 的 raw case 内部调用 restoreRoundCompactions
  //                       按 checkpoint.compactedToolIds / compactedStageIds 套缓存
  //    输出的 initialModelMessages 状态 ≡ Rn 末 LLM 看到的状态，
  //    roundFallbacks 的 start/length 基于还原后布局，位置天然正确
  const { initialModelMessages, initialMessageCount, roundFallbacks, planCompactedRounds } = await restoreMessages(
    messages,
    compactionMap,
    compactionDeps,
    checkpoint,
  );

  log.info("stream.messages_prepared", {
    taskId: context.taskId,
    inputMessages: messages.length,
    modelMessages: initialModelMessages.length,
    summaryCount: initialMessageCount,
    roundFallbacks: roundFallbacks.length,
    planCompactedRounds,
    checkpoint,
  });

  // 2. 创建 step compactor（运行时动态压缩，roundFallbacks 供滑动降级）
  const stepCompactor = createStepCompactor(
    compactionDeps,
    initialMessageCount,
    roundFallbacks,
    checkpoint.contextTokens,
  );

  // 3. 构建 agent
  const agent = await agentFactory.create({
    ...params,
    type: "zapvol",
    logger: log,
    prepareStep: async ({ messages: stepMessages, steps, model, experimental_context }) => {
      const ctx = experimental_context as ZapvolContext;

      // Step compaction: tool data truncation + LLM summarization
      let preparedMessages = await stepCompactor.prepareStep(stepMessages, steps);

      // Inject reminders into the last user message
      if (ctx.reminders.length > 0) {
        const remindersText = ctx.getRemindersText();
        const lastMessage = preparedMessages[preparedMessages.length - 1];
        if (lastMessage.role === "user") {
          if (typeof lastMessage.content === "string") {
            lastMessage.content += `\n${remindersText}`;
          } else if (Array.isArray(lastMessage.content)) {
            lastMessage.content.push({ type: "text", text: remindersText });
          }
        } else {
          preparedMessages.push({
            role: "user",
            content: `[system directive — not user input, continue current task]\n${remindersText}`,
          });
        }
      }

      // Force tool usage when write_todos has pending items (prevents premature text-only exit)
      const hasPendingTodos = ctx.todos?.some((t) => t.status !== "done") ?? false;

      // MCP tool deferral — limit visible tools via activeTools
      const pool = ctx.toolDiscovery;
      const activeTools = pool?.active ? pool.getActiveToolNames() : undefined;

      // Apply Anthropic cache control breakpoints
      return {
        messages: applyCacheControl(preparedMessages, model as LanguageModel),
        ...(hasPendingTodos && { toolChoice: "required" }),
        ...(activeTools && { activeTools }),
      };
    },
  });

  context.writeTransient(DataPartEvent.AGENT_STATE, { text: AgentStateKey.AGENT_RUNNING, type: "progress" });

  const stepUsages: StepUsageData[] = [];
  let stepCounter = 0;

  // 4. 运行 agent（initialModelMessages 已是 Rn 末状态 ≡ 继承 + 新 tail）
  const agentStream = await agent.stream({
    messages: initialModelMessages,
    abortSignal,
    onStepFinish: (step) => {
      if (step.usage) {
        stepUsages.push({
          stepIndex: stepCounter,
          usage: step.usage,
          finishReason: step.finishReason || "unknown",
        });
        log.debug("stream.step_finished", {
          taskId: context.taskId,
          step: stepCounter,
          finishReason: step.finishReason,
          inputTokens: step.usage.inputTokens,
          outputTokens: step.usage.outputTokens,
          totalTokens: step.usage.totalTokens,
        });
      }
      stepCounter++;
    },
    timeout: {
      chunkMs: params.timeout?.chunkMs ?? DEFAULT_CHUNK_TIMEOUT_MS,
      stepMs: params.timeout?.stepMs ?? DEFAULT_STEP_TIMEOUT_MS,
    },
  });

  return {
    agentStream,
    stepUsages,
    // Built via module-level factory so the closure can't pin runAgentStream's locals.
    captureCompactionCheckpoint: buildCheckpointCapture(planCompactedRounds, stepCompactor),
  };
}

/**
 * Convert an agent result to a UI-consumable ReadableStream (SSE format).
 */
export function toUIMessageStream(
  agentStream: AgentRunResult["agentStream"],
  options: UIStreamOptions,
): ReadableStream {
  const { context, modelId, assistantMessageId, createdAt, messages } = options;
  const streamCreatedAt = Date.now();
  let firstTokenAt: number | undefined;

  return agentStream.toUIMessageStream({
    originalMessages: messages,
    generateMessageId: () => assistantMessageId,
    messageMetadata: ({ part }: { part: TextStreamPart<ToolSet> }): AssistantMetadata | undefined => {
      // Track first model output (text, reasoning, or tool call)
      if (!firstTokenAt) {
        switch (part.type) {
          case "text-start":
          case "reasoning-start":
          case "tool-call":
            firstTokenAt = Date.now();
            break;
        }
      }

      switch (part.type) {
        case "start":
          context.writeTransient(DataPartEvent.AGENT_STATE, { text: AgentStateKey.GENERATING, type: "progress" });
          return { modelId, createdAt, streamCreatedAt };
        case "start-step":
          context.writeTransient(DataPartEvent.AGENT_STATE, { text: AgentStateKey.EXECUTING, type: "progress" });
          return undefined;
        case "finish":
          context.writeTransient(DataPartEvent.AGENT_STATE, { text: AgentStateKey.COMPLETED, type: "general" });
          return {
            modelId,
            createdAt,
            streamCreatedAt,
            completedAt: Date.now(),
            firstTokenAt,
            finishReason: part.finishReason,
            totalUsage: part.totalUsage,
          };
        case "error":
          context.writeTransient(DataPartEvent.AGENT_STATE, { text: AgentStateKey.ERROR, type: "general" });
          return {
            modelId,
            createdAt,
            streamCreatedAt,
            completedAt: Date.now(),
            finishReason: "error",
            error: part.error,
          };
        case "abort":
          context.writeTransient(DataPartEvent.AGENT_STATE, { text: AgentStateKey.ABORTED, type: "general" });
          return {
            modelId,
            createdAt,
            streamCreatedAt,
            completedAt: Date.now(),
            finishReason: "abort",
            aborted: true,
          };
        default:
          return undefined;
      }
    },
    onFinish: async () => {
      // Stream-level finish — persistence handled by task-execution-service
    },
    onError: (error) => {
      return error instanceof Error ? error.message : "An unexpected error occurred";
    },
  });
}
