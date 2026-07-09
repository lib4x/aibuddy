import type {
  CompactionJobRow,
  CompactionJobStatus,
  FallbackTier,
  RollingSummary,
  RollingSummaryPayload,
} from "@zapvol/common";
import type { StoredToolCompaction } from "@zapvol/backend";

import type { taskCompaction, taskCompactionLog, taskToolCompaction } from "@/db/schemas";

type TaskCompactionRow = typeof taskCompaction.$inferSelect;
type TaskCompactionLogRow = typeof taskCompactionLog.$inferSelect;
type TaskToolCompactionRow = typeof taskToolCompaction.$inferSelect;

// ---- DB → API ----

export function toRollingSummary(row: TaskCompactionRow): RollingSummary {
  return {
    id: row.id,
    taskId: row.taskId,
    assistantId: row.assistantId,
    payload: row.payload as RollingSummaryPayload,
    fallbackTier: (row.fallbackTier as FallbackTier | null) ?? null,
    inputTokens: row.inputTokens ?? null,
    outputTokens: row.outputTokens ?? null,
    cachedInputTokens: row.cachedInputTokens ?? null,
    modelId: row.modelId ?? null,
    createdAt: row.createdAt,
  };
}

export function toCompactionJobRow(row: TaskCompactionLogRow): CompactionJobRow {
  return {
    taskId: row.taskId,
    assistantId: row.assistantId,
    status: row.status as CompactionJobStatus,
    fallbackTier: (row.fallbackTier as FallbackTier | null) ?? null,
    enqueuedAt: row.enqueuedAt,
    processingAt: row.processingAt ?? null,
    completedAt: row.completedAt ?? null,
    attemptCount: row.attemptCount,
    error: row.error ?? null,
  };
}

export function toStoredToolCompaction(row: TaskToolCompactionRow): StoredToolCompaction {
  return {
    toolCallId: row.toolCallId,
    toolName: row.toolName,
    payload: row.payload,
    rawTokens: row.rawTokens ?? null,
    compactedTokens: row.compactedTokens ?? null,
    offloadRef: row.offloadRef ?? null,
    method: (row.method as "trim" | "llm" | null) ?? null,
  };
}
