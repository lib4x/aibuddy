import { and, desc, eq, gte } from "drizzle-orm";

import type { CompactionAuditRepository } from "@zapvol/backend";

import type { Database } from "@/db";
import { taskToolCompaction } from "@/db/schemas";
import { toCompactionEvent } from "@/mappers/compaction-mapper";

export function createTaskToolCompactionRepository(db: Database): CompactionAuditRepository {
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
        })
        // UNIQUE (task_id, tool_call_id, phase) → silently absorb duplicates.
        .onConflictDoNothing();
    },

    async findEventsByTask(taskId) {
      const rows = await db.query.taskToolCompaction.findMany({
        where: eq(taskToolCompaction.taskId, taskId),
        orderBy: (e, { desc: d }) => d(e.occurredAt),
      });
      return rows.map(toCompactionEvent);
    },

    async findEventsByPhase(phase, since) {
      const rows = await db
        .select()
        .from(taskToolCompaction)
        .where(and(eq(taskToolCompaction.phase, phase), gte(taskToolCompaction.occurredAt, since)))
        .orderBy(desc(taskToolCompaction.occurredAt));
      return rows.map(toCompactionEvent);
    },
  };
}
