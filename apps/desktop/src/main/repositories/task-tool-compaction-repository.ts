import { and, desc, eq, gte } from "drizzle-orm";

import type {
  CompactionEvent,
  CompactionPhase,
  FallbackTier,
} from "@zapvol/common";
import type { CompactionAuditRepository } from "@zapvol/backend";

import type { DesktopDatabase } from "../db";
import { taskToolCompaction } from "../db/schemas";

type TaskToolCompactionRow = typeof taskToolCompaction.$inferSelect;

function toCompactionEvent(row: TaskToolCompactionRow): CompactionEvent {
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
    occurredAt: new Date(row.occurredAt),
  };
}

export function createTaskToolCompactionRepository(db: DesktopDatabase): CompactionAuditRepository {
  return {
    async recordEvent(taskId, event) {
      await db
        .insert(taskToolCompaction)
        .values({
          taskId,
          toolCallId: event.toolCallId,
          toolName: event.toolName,
          assistantId: event.assistantId,
          phase: event.phase,
          fallbackTier: event.fallbackTier ?? null,
          rawTokenCount: event.rawTokenCount ?? null,
          compactedTokenCount: event.compactedTokenCount ?? null,
          offloadRef: event.offloadRef ?? null,
          occurredAt: Date.now(),
        })
        // UNIQUE (task_id, tool_call_id, phase) → silently absorb duplicates.
        .onConflictDoNothing();
    },

    async findEventsByTask(taskId) {
      const rows = await db
        .select()
        .from(taskToolCompaction)
        .where(eq(taskToolCompaction.taskId, taskId))
        .orderBy(desc(taskToolCompaction.occurredAt));
      return rows.map(toCompactionEvent);
    },

    async findEventsByPhase(phase, since) {
      const rows = await db
        .select()
        .from(taskToolCompaction)
        .where(and(eq(taskToolCompaction.phase, phase), gte(taskToolCompaction.occurredAt, since.getTime())))
        .orderBy(desc(taskToolCompaction.occurredAt));
      return rows.map(toCompactionEvent);
    },
  };
}
