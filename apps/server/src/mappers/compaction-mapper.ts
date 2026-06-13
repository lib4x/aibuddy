import type { StoredToolCompaction } from "@zapvol/backend";
import type {
  CompactionJobRow,
  CompactionJobStatus,
  FallbackTier,
  RollingSummary,
  RollingSummaryPayload,
} from "@zapvol/common";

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
    addedEntryCount: row.addedEntryCount ?? null,
    supersededEntryCount: row.supersededEntryCount ?? null,
  };
}

export function toStoredToolCompaction(row: TaskToolCompactionRow): StoredToolCompaction {
  return {
    toolCallId: row.toolCallId,
    toolName: row.toolName,
    payload: row.payload,
    rawTokenCount: row.rawTokenCount ?? null,
    compactedTokenCount: row.compactedTokenCount ?? null,
    offloadRef: row.offloadRef ?? null,
  };
}
