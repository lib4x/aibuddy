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
}

/**
 * Build and execute an agent stream.
 *
 * Flow:
 * 1. prepareInitialMessages — 从 ZapvolMessage[] 做预算填充压缩 → ModelMessage[]
 * 2. createStepCompactor — 构建运行时压缩器
 * 3. agentFactory.create — 构建 ToolLoopAgent（model + tools + prepareStep）
 * 4. agent.stream — 运行，prepareStep 每步做工具截断 + LLM 摘要
 */
export async function runAgentStream(params: AgentRunParams): Promise<AgentRunResult> {
  const { context, messages, compactionMap, compactionDeps, abortSignal } = params;
  const log = compactionDeps.logger.child({ module: "agent-stream" });

  context.writeTransient(DataPartEvent.AGENT_STATE, { text: AgentStateKey.BUILDING_AGENT, type: "progress" });

  // 1. 初始消息压缩：ZapvolMessage[] → 递进压缩 → ModelMessage[] + roundFallbacks
  const { initialModelMessages, initialMessageCount, roundFallbacks } = await prepareInitialMessages(
    messages,
    compactionMap,
    compactionDeps,
    params.lastContextTokens,
  );

  log.info("stream.messages_prepared", {
    taskId: context.taskId,
    inputMessages: messages.length,
    modelMessages: initialModelMessages.length,
    summaryCount: initialMessageCount,
    roundFallbacks: roundFallbacks.length,
    lastContextTokens: params.lastContextTokens,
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

  // 4. 运行 agent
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

  return { agentResult, stepUsages };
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
