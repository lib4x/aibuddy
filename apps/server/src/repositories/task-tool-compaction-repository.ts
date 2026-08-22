import { and, eq } from "drizzle-orm";

import type { StoredToolCompaction, ToolCompactionRepository } from "@aibuddy/compaction";

import type { Database } from "@/db";
import { taskToolCompaction } from "@/db/schemas";
import { toStoredToolCompaction } from "@/mappers/compaction-mapper";

/**
 * PG `ToolCompactionRepository`, scoped to one `sourceType` ("task" | "chat").
 * The repo interface passes the host id (sourceId) per call; the factory binds the
 * discriminator, so the engine stays source-agnostic. Store key is
 * (source_type, source_id, tool_call_id) with upsert.
 */
export function createCompactionToolRepository(db: Database, sourceType: string): ToolCompactionRepository {
  return {
    async put(sourceId, entry) {
      await db
        .insert(taskToolCompaction)
        .values({
          sourceType,
          sourceId,
          toolCallId: entry.toolCallId,
          toolName: entry.toolName,
          payload: entry.payload,
          rawTokens: entry.rawTokens,
          compactedTokens: entry.compactedTokens,
          offloadRef: entry.offloadRef,
          method: entry.method,
        })
        // Re-compacting the same call overwrites.
        .onConflictDoUpdate({
          target: [taskToolCompaction.sourceType, taskToolCompaction.sourceId, taskToolCompaction.toolCallId],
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

    async find(sourceId, toolCallId): Promise<StoredToolCompaction | null> {
      const row = await db.query.taskToolCompaction.findFirst({
        where: and(
          eq(taskToolCompaction.sourceType, sourceType),
          eq(taskToolCompaction.sourceId, sourceId),
          eq(taskToolCompaction.toolCallId, toolCallId),
        ),
      });
      return row ? toStoredToolCompaction(row) : null;
    },
  };
}
