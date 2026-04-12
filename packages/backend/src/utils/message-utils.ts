import type { LanguageModelUsage } from "ai";

import type { AssistantMetadata, ZapvolMessage } from "@zapvol/common";

/** Accumulate two usage objects (HITL: agent pause/resume triggers onFinish multiple times) */
export function mergeUsage(prev: LanguageModelUsage, curr: LanguageModelUsage): LanguageModelUsage {
  return {
    inputTokens: (prev.inputTokens ?? 0) + (curr.inputTokens ?? 0),
    outputTokens: (prev.outputTokens ?? 0) + (curr.outputTokens ?? 0),
    totalTokens: (prev.totalTokens ?? 0) + (curr.totalTokens ?? 0),
    inputTokenDetails: prev.inputTokenDetails ?? curr.inputTokenDetails,
    outputTokenDetails: prev.outputTokenDetails ?? curr.outputTokenDetails,
  };
}

/**
 * Split assistant metadata into rest metadata and totalUsage for independent storage
 * @param metadata
 */
export function splitAssistantMetadata(metadata: AssistantMetadata): {
  metadata: Omit<AssistantMetadata, "totalUsage">;
  totalUsage: LanguageModelUsage | null;
} {
  const { totalUsage, ...rest } = metadata;
  return { metadata: rest, totalUsage: totalUsage ?? null };
}

/** Collect all adjacent user messages ending at endIdx, merge their parts into one */
export function mergeAdjacentUserMessages(
  messages: readonly { role: string; parts: readonly unknown[] }[],
  endIdx: number,
): ZapvolMessage | undefined {
  if (endIdx < 0 || endIdx >= messages.length) return undefined;
  if (messages[endIdx].role !== "user") return undefined;

  let startIdx = endIdx;
  while (startIdx > 0 && messages[startIdx - 1].role === "user") startIdx--;

  if (startIdx === endIdx) return messages[endIdx] as ZapvolMessage;

  const allParts: unknown[] = [];
  for (let i = startIdx; i <= endIdx; i++) allParts.push(...messages[i].parts);
  const base = messages[startIdx] as ZapvolMessage;
  return { ...base, parts: allParts } as ZapvolMessage;
}
