import type { ModelInteraction } from "@aibuddy/ai";

import { modelUsage } from "@/db/schemas";

type NewModelUsage = typeof modelUsage.$inferInsert;

/** ModelInteraction event (+ its cost priced at write time, null when unpriced) → `model_usage` insert row. */
export function toNewModelUsage(event: ModelInteraction, costUsd: number | null): NewModelUsage {
  return {
    requestId: event.context.requestId ?? null,
    userId: event.context.userId ?? null,
    source: event.context.source,
    taskId: event.context.taskId ?? null,
    conversationId: event.context.conversationId ?? null,
    provider: event.provider,
    modelId: event.modelId,
    byok: event.byok,
    inputTokens: event.usage.inputTokens,
    outputTokens: event.usage.outputTokens,
    totalTokens: event.usage.totalTokens,
    cacheReadTokens: event.usage.cacheReadTokens ?? null,
    cacheWriteTokens: event.usage.cacheWriteTokens ?? null,
    reasoningTokens: event.usage.reasoningTokens ?? null,
    outcome: event.outcome,
    errorKind: event.errorKind ?? null,
    durationMs: event.durationMs,
    costUsd,
  };
}
