import { toUIMessageStream, type StreamTextResult, type TextStreamPart, type ToolSet } from "ai";

import { AgentStateKey, asUIMessages, DataPartEvent, type AssistantMetadata } from "@aibuddy/common";

import { describeError, formatErrorLine } from "../utils/error-utils";
import type { RuntimeContext } from "./context";
import type { UIStreamParams } from "./types";

/**
 * Convert an agent stream to a UI-consumable ReadableStream (SSE format).
 *
 * Pure adapter: takes the StreamTextResult produced by `agentLoop` and maps
 * it to the wire format consumed by web/desktop. No compaction, no context
 * mutation beyond writing transient `AGENT_STATE` progress events.
 */
export function toAgentUIMessageStream(
  agentStream: StreamTextResult<ToolSet, RuntimeContext, never>,
  params: UIStreamParams,
): ReadableStream {
  const { context, modelId, assistantMessageId, createdAt, messages } = params;
  const streamCreatedAt = Date.now();
  let firstTokenAt: number | undefined;

  return toUIMessageStream({
    stream: agentStream.stream,
    // meta role(压缩标记 compact_boundary)是 aibuddy 内部记账,不进 AI SDK 的 originalMessages
    originalMessages: asUIMessages(messages),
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
            error: describeError(part.error),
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
    onEnd: async () => {
      // Stream-level finish — persistence handled by task-execution-service
    },
    onError: (error) => formatErrorLine(error),
  });
}
