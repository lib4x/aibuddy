import type { LanguageModel, StreamTextResult, TextStreamPart, ToolSet } from "ai";

import { AgentStateKey, DataPartEvent, type AssistantMetadata } from "@zapvol/common";

import { agentFactory } from "./agent-factory";
import { createStepCompactor, prepareInitialMessages } from "./compaction";
import type { ZapvolContext } from "./context";
import { applyCacheControl } from "./model";
import type { AgentRunParams, StepUsageData, UIStreamOptions } from "./types";

/** Default timeout values — used when business layer doesn't specify */
const DEFAULT_CHUNK_TIMEOUT_MS = 120_000;
const DEFAULT_STEP_TIMEOUT_MS = 300_000;

/** Result of runAgentStream — consumed by both task orchestrator (SSE) and chat service (WS) */
export interface AgentRunResult {
  agentResult: StreamTextResult<ToolSet, never>;
  stepUsages: StepUsageData[];
  /**
   * Cross-round compression state getters (three-layer indices).
   *
   * Call AFTER the agent stream fully drains (e.g. in onFinish). All three indices
   * must be persisted together with contextTokens in finalizeRound — they describe
   * the same snapshot of Rn's final compressed state. Next round's prepareInitialMessages
   * uses them to eagerly restore per-round so the initial state matches lastContextTokens.
   */
  /** Round layer index — count of compactable rounds compressed at end of Rn */
  getCompactedRoundCount: () => number;
  /** Tool layer index — toolCallIds truncated at end of Rn */
  getCompactedToolIds: () => string[];
  /** Stage layer index — anchorToolCallIds with stage summary applied at end of Rn */
  getCompactedStageIds: () => string[];
}

/**
 * Build and execute an agent stream.
 *
 * Flow:
 * 1. prepareInitialMessages — 三层压缩决策 + 跨轮次前置还原一次性完成
 *    round 层按 priorCompactedCount 决策；raw round 内部调用 restoreRoundCompactions
 *    做 tool/stage 层还原 → 输出状态 ≡ Rn 末 LLM 看到的状态
 * 2. createStepCompactor — 构建运行时压缩器
 * 3. agentFactory.create — 构建 ToolLoopAgent（model + tools + prepareStep）
 * 4. agent.stream — 运行，prepareStep 每步做工具截断 + LLM 摘要
 */
export async function runAgentStream(params: AgentRunParams): Promise<AgentRunResult> {
  const { context, messages, compactionMap, compactionDeps, abortSignal } = params;
  const log = compactionDeps.logger.child({ module: "agent-stream" });

  context.writeTransient(DataPartEvent.AGENT_STATE, { text: AgentStateKey.BUILDING_AGENT, type: "progress" });

  // 1. 初始消息准备（三层前置压缩 + 还原一体化）：
  //    - round 层：按 priorCompactedCount 决定 raw/summary/dropped
  //    - tool / stage 层：buildResult 的 raw case 内部调用 restoreRoundCompactions
  //                       按 priorCompactedToolIds / priorCompactedStageIds 套缓存
  //    输出的 initialModelMessages 状态 ≡ Rn 末 LLM 看到的状态，
  //    roundFallbacks 的 start/length 基于还原后布局，位置天然正确
  const { initialModelMessages, initialMessageCount, roundFallbacks, planCompactedCount } =
    await prepareInitialMessages(
      messages,
      compactionMap,
      compactionDeps,
      params.lastContextTokens,
      params.priorCompactedCount,
      params.priorCompactedToolIds,
      params.priorCompactedStageIds,
    );

  log.info("stream.messages_prepared", {
    taskId: context.taskId,
    inputMessages: messages.length,
    modelMessages: initialModelMessages.length,
    summaryCount: initialMessageCount,
    roundFallbacks: roundFallbacks.length,
    planCompactedCount,
    lastContextTokens: params.lastContextTokens,
    priorCompactedCount: params.priorCompactedCount,
    priorCompactedToolIds: params.priorCompactedToolIds?.length ?? 0,
    priorCompactedStageIds: params.priorCompactedStageIds?.length ?? 0,
  });

  // 2. 创建 step compactor（运行时动态压缩，roundFallbacks 供滑动降级）
  const stepCompactor = createStepCompactor(
    compactionDeps,
    initialMessageCount,
    roundFallbacks,
    params.lastContextTokens,
  );

  // 3. 构建 agent
  const agent = await agentFactory.create({
    ...params,
    type: "zapvol",
    logger: compactionDeps.logger,
    prepareStep: async ({ messages: stepMessages, steps, model, experimental_context }) => {
      const ctx = experimental_context as ZapvolContext;

      // Step compaction: tool data truncation + LLM summarization
      let preparedMessages = await stepCompactor(stepMessages, steps);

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

      // Apply Anthropic cache control breakpoints
      return {
        messages: applyCacheControl(preparedMessages, model as LanguageModel),
        ...(hasPendingTodos && { toolChoice: "required" }),
      };
    },
  });

  context.writeTransient(DataPartEvent.AGENT_STATE, { text: AgentStateKey.AGENT_RUNNING, type: "progress" });

  const stepUsages: StepUsageData[] = [];
  let stepCounter = 0;

  // 4. 运行 agent（initialModelMessages 已是 Rn 末状态 ≡ 继承 + 新 tail）
  const agentResult = await agent.stream({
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
    agentResult,
    stepUsages,
    getCompactedRoundCount: () => planCompactedCount + stepCompactor.getRuntimeCompactedCount(),
    getCompactedToolIds: () => stepCompactor.getCompactedToolIds(),
    getCompactedStageIds: () => stepCompactor.getCompactedStageIds(),
  };
}

/**
 * Convert an agent result to a UI-consumable ReadableStream (SSE format).
 */
export function toUIMessageStream(
  agentResult: AgentRunResult["agentResult"],
  options: UIStreamOptions,
): ReadableStream {
  const { context, modelId, assistantMessageId, createdAt, messages } = options;
  const streamCreatedAt = Date.now();
  let firstTokenAt: number | undefined;

  return agentResult.toUIMessageStream({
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
