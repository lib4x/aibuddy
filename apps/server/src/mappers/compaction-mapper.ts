import type {
  CompactionEntry,
  CompactionEvent,
  CompactionPhase,
  EntryConfidence,
  EntryContent,
  EntryType,
  ExtractionRow,
  ExtractionStatus,
  FallbackTier,
} from "@zapvol/common";

import type { taskCompaction, taskCompactionLog, taskToolCompaction } from "@/db/schemas";

type TaskCompactionRow = typeof taskCompaction.$inferSelect;
type TaskCompactionLogRow = typeof taskCompactionLog.$inferSelect;
type TaskToolCompactionRow = typeof taskToolCompaction.$inferSelect;

// ---- DB → API ----

export function toCompactionEntry(row: TaskCompactionRow): CompactionEntry {
  return {
    id: row.id,
    taskId: row.taskId,
    assistantId: row.assistantId,
    entryType: row.entryType as EntryType,
    content: row.content as EntryContent,
    confidence: row.confidence as EntryConfidence,
    addedAt: row.addedAt,
    supersededByEntryId: row.supersededByEntryId ?? null,
    supersededAt: row.supersededAt ?? null,
    supersededReason: row.supersededReason ?? null,
  };
}

export function toExtractionRow(row: TaskCompactionLogRow): ExtractionRow {
  return {
    taskId: row.taskId,
    assistantId: row.assistantId,
    status: row.status as ExtractionStatus,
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

export function toCompactionEvent(row: TaskToolCompactionRow): CompactionEvent {
  return {
    id: row.id,
    taskId: row.taskId,
    assistantId: row.assistantId ?? null,
    toolCallId: row.toolCallId,
    toolName: row.toolName,
    phase: row.phase as CompactionPhase,
    fallbackTier: (row.fallbackTier as FallbackTier | null) ?? null,
    rawTokenCount: row.rawTokenCount ?? null,
    compactedTokenCount: row.compactedTokenCount ?? null,
    offloadRef: row.offloadRef ?? null,
    occurredAt: row.occurredAt,
  };
}
