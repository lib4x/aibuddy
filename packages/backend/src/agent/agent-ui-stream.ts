import type { StreamTextResult, TextStreamPart, ToolSet } from "ai";

import { AgentStateKey, DataPartEvent, type AssistantMetadata } from "@zapvol/common";

import type { UIStreamOptions } from "./types";

/**
 * Convert an agent stream to a UI-consumable ReadableStream (SSE format).
 *
 * Pure adapter: takes the StreamTextResult produced by `runAgentRound` and maps
 * it to the wire format consumed by web/desktop. No compaction, no context
 * mutation beyond writing transient `AGENT_STATE` progress events.
 */
export function toUIMessageStream(
  agentStream: StreamTextResult<ToolSet, never>,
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
