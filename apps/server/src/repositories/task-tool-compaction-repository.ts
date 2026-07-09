import { and, eq } from "drizzle-orm";

import type { StoredToolCompaction, ToolCompactionRepository } from "@zapvol/backend";

import type { Database } from "@/db";
import { taskToolCompaction } from "@/db/schemas";
import { toStoredToolCompaction } from "@/mappers/compaction-mapper";

export function createTaskToolCompactionRepository(db: Database): ToolCompactionRepository {
  return {
    async put(taskId, entry) {
      await db
        .insert(taskToolCompaction)
        .values({
          taskId,
          toolCallId: entry.toolCallId,
          toolName: entry.toolName,
          payload: entry.payload,
          rawTokens: entry.rawTokens,
          compactedTokens: entry.compactedTokens,
          offloadRef: entry.offloadRef,
          method: entry.method,
        })
        // Store key (task_id, tool_call_id) — re-compacting the same call overwrites.
        .onConflictDoUpdate({
          target: [taskToolCompaction.taskId, taskToolCompaction.toolCallId],
          set: {
            toolName: entry.toolName,
            payload: entry.payload,
            rawTokens: entry.rawTokens,
            compactedTokens: entry.compactedTokens,
            offloadRef: entry.offloadRef,
            method: entry.method,
          },
        });
    },

    async find(taskId, toolCallId): Promise<StoredToolCompaction | null> {
      const row = await db.query.taskToolCompaction.findFirst({
        where: and(eq(taskToolCompaction.taskId, taskId), eq(taskToolCompaction.toolCallId, toolCallId)),
      });
      return row ? toStoredToolCompaction(row) : null;
    },
  };
}
