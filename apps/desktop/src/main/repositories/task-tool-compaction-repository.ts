import { and, eq } from "drizzle-orm";

import type { StoredToolCompaction, ToolCompactionRepository } from "@zapvol/backend";

import type { DesktopDatabase } from "../db";
import { taskToolCompaction } from "../db/schemas";

type TaskToolCompactionRow = typeof taskToolCompaction.$inferSelect;

function toStoredToolCompaction(row: TaskToolCompactionRow): StoredToolCompaction {
  return {
    toolCallId: row.toolCallId,
    toolName: row.toolName,
    // payload is JSON-encoded text in SQLite; parse back to the compacted ToolPart.
    payload: JSON.parse(row.payload),
    rawTokenCount: row.rawTokenCount ?? null,
    compactedTokenCount: row.compactedTokenCount ?? null,
    offloadRef: row.offloadRef ?? null,
  };
}

export function createTaskToolCompactionRepository(db: DesktopDatabase): ToolCompactionRepository {
  return {
    async put(taskId, entry) {
      await db
        .insert(taskToolCompaction)
        .values({
          taskId,
          toolCallId: entry.toolCallId,
          toolName: entry.toolName,
          payload: JSON.stringify(entry.payload),
          rawTokenCount: entry.rawTokenCount,
          compactedTokenCount: entry.compactedTokenCount,
          offloadRef: entry.offloadRef,
          createdAt: Date.now(),
        })
        // Store key (task_id, tool_call_id) — re-compacting the same call overwrites.
        .onConflictDoUpdate({
          target: [taskToolCompaction.taskId, taskToolCompaction.toolCallId],
          set: {
            toolName: entry.toolName,
            payload: JSON.stringify(entry.payload),
            rawTokenCount: entry.rawTokenCount,
            compactedTokenCount: entry.compactedTokenCount,
            offloadRef: entry.offloadRef,
          },
        });
    },

    async find(taskId, toolCallId): Promise<StoredToolCompaction | null> {
      const row = await db
        .select()
        .from(taskToolCompaction)
        .where(and(eq(taskToolCompaction.taskId, taskId), eq(taskToolCompaction.toolCallId, toolCallId)))
        .get();
      return row ? toStoredToolCompaction(row) : null;
    },
  };
}
