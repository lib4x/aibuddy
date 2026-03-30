import type { LanguageModel, TextStreamPart, ToolSet } from "ai";

import { DataPartEvent, type AssistantMetadata } from "@zapvol/common";

import { agentFactory } from "./agent-factory";
import { createStepCompactor, prepareInitialMessages } from "./compaction";
import type { ZapvolContext } from "./context";
import { applyCacheControl } from "./model";
import type { AgentStreamParams, StepUsageData } from "./types";

/** Chunk-level timeout: max time between chunks before aborting */
const AGENT_CHUNK_TIMEOUT_MS = 120_000;
/** Step-level timeout: max time for a single agent step */
const AGENT_STEP_TIMEOUT_MS = 300_000;

/**
 * Build and execute an agent stream.
 *
 * Flow:
 * 1. prepareInitialMessages — 从 ZapvolMessage[] 做预算填充压缩 → ModelMessage[]
 * 2. agentFactory.create — 构建 ToolLoopAgent（model + tools + prepareStep）
 * 3. agent.stream — 运行，prepareStep 每步做工具截断 + LLM 摘要
 * 4. toUIMessageStream — 转为前端流格式
 */
export async function buildAgentStream(params: AgentStreamParams): Promise<{
  stream: ReadableStream;
  stepUsages: StepUsageData[];
  agentResult: Awaited<ReturnType<import("ai").ToolLoopAgent["stream"]>>;
}> {
  const { context, messages, compactionMap, compactionDeps, assistantMessageId, abortSignal } = params;
  const modelId = params.modelId ?? "";

  context.writeTransient(DataPartEvent.AGENT_STATE, { text: "构建智能体...", type: "progress" });

  // 1. 初始消息压缩：ZapvolMessage[] → 递进压缩 → ModelMessage[] + roundFallbacks
  const { initialModelMessages, initialMessageCount, roundFallbacks } = await prepareInitialMessages(
    messages,
    compactionMap,
    compactionDeps,
    params.lastContextTokens,
    params.globalSummary,
  );

  // 2. 创建 step compactor（运行时动态压缩，roundFallbacks 供滑动降级）
  const compactStep = createStepCompactor(
    compactionDeps,
    initialMessageCount,
    roundFallbacks,
    params.lastContextTokens,
  );

  // 3. 构建 agent
  const agent = await agentFactory.create({
    type: "zapvol",
    tier: params.tier ?? "pro",
    context,
    modelId: params.modelId,
    toolKeys: params.toolKeys,
    providerKeys: params.providerKeys,
    mcpTools: params.mcpTools as Record<string, unknown> as import("ai").ToolSet | undefined,
    prepareStep: async ({ messages: stepMessages, steps, model, experimental_context }) => {
      const ctx = experimental_context as ZapvolContext;

      // Step compaction: tool data truncation + LLM summarization
      let preparedMessages = await compactStep(stepMessages, steps);

      // Inject reminders into the last user message
      if (ctx.reminders.length > 0) {
        const reminderText = ctx.getRemindersText();
        const lastMessage = preparedMessages[preparedMessages.length - 1];
        if (lastMessage.role === "user") {
          if (typeof lastMessage.content === "string") {
            lastMessage.content += `\n${reminderText}`;
          } else if (Array.isArray(lastMessage.content)) {
            lastMessage.content = [...lastMessage.content, { type: "text" as const, text: reminderText }];
          }
        } else {
          preparedMessages = [...preparedMessages, { role: "user" as const, content: reminderText }];
        }
      }

      // Apply Anthropic cache control breakpoints
      return {
        messages: applyCacheControl(preparedMessages, model as LanguageModel),
      };
    },
  });

  context.writeTransient(DataPartEvent.AGENT_STATE, { text: "智能体运行中...", type: "progress" });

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
      }
      stepCounter++;
    },
    timeout: {
      chunkMs: AGENT_CHUNK_TIMEOUT_MS,
      stepMs: AGENT_STEP_TIMEOUT_MS,
    },
  });

  const createdAt = Date.now();

  // 5. 转为前端流
  const stream = agentResult.toUIMessageStream({
    originalMessages: params.messages,
    generateMessageId: () => assistantMessageId,
    // 重要步骤：metadata
    messageMetadata: ({ part }: { part: TextStreamPart<ToolSet> }): AssistantMetadata | undefined => {
      switch (part.type) {
        case "start":
          context.writeTransient(DataPartEvent.AGENT_STATE, { text: "生成中...", type: "progress" });
          return { modelId, createdAt };
        case "start-step":
          context.writeTransient(DataPartEvent.AGENT_STATE, { text: "执行中...", type: "progress" });
          return undefined;
        case "finish":
          context.writeTransient(DataPartEvent.AGENT_STATE, { text: "完成", type: "general" });
          return {
            modelId,
            createdAt,
            completedAt: Date.now(),
            finishReason: part.finishReason,
            totalUsage: part.totalUsage,
          };
        case "error":
          context.writeTransient(DataPartEvent.AGENT_STATE, { text: "出错", type: "general" });
          return { modelId, createdAt, completedAt: Date.now(), finishReason: "error", error: part.error };
        case "abort":
          context.writeTransient(DataPartEvent.AGENT_STATE, { text: "已中断", type: "general" });
          return {
            modelId,
            createdAt,
            completedAt: Date.now(),
            finishReason: "abort",
            aborted: true,
            abortedAt: Date.now(),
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

  return { stream, stepUsages, agentResult };
}
