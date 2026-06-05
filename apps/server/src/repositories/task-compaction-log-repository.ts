import { and, eq, inArray, sql } from "drizzle-orm";

import type { ExtractionResult, ExtractionRow } from "@zapvol/common";
import type { ExtractionJobRepository } from "@zapvol/backend";

import type { Database } from "@/db";
import { taskCompactionLog } from "@/db/schemas";
import { toExtractionRow } from "@/mappers/compaction-mapper";

export function createTaskCompactionLogRepository(db: Database): ExtractionJobRepository {
  return {
    async upsertJob(taskId, assistantId) {
      // ON CONFLICT DO NOTHING returns nothing on conflict — fall back to SELECT
      // so the caller always gets a row. The composite PK is the idempotency lock.
      const inserted = await db
        .insert(taskCompactionLog)
        .values({ taskId, assistantId, status: "pending" })
        .onConflictDoNothing()
        .returning();

      if (inserted[0]) return toExtractionRow(inserted[0]);

      const existing = await db.query.taskCompactionLog.findFirst({
        where: and(eq(taskCompactionLog.taskId, taskId), eq(taskCompactionLog.assistantId, assistantId)),
      });
      if (!existing) throw new Error("upsertJob: row missing after conflict");
      return toExtractionRow(existing);
    },

    async findJobByAssistantId(taskId, assistantId) {
      const row = await db.query.taskCompactionLog.findFirst({
        where: and(eq(taskCompactionLog.taskId, taskId), eq(taskCompactionLog.assistantId, assistantId)),
      });
      return row ? toExtractionRow(row) : null;
    },

    async markPending(row) {
      await db
        .update(taskCompactionLog)
        .set({ status: "pending", processingAt: null })
        .where(rowMatch(row));
    },

    async markProcessing(row) {
      // CAS: only flip to `processing` if status is still claimable. Concurrent
      // workers that lose the race get an empty `.returning()` result and the
      // caller short-circuits in runCompactionExtraction.
      const claimed = await db
        .update(taskCompactionLog)
        .set({
          status: "processing",
          processingAt: new Date(),
          attemptCount: sql`${taskCompactionLog.attemptCount} + 1`,
        })
        .where(and(rowMatch(row), inArray(taskCompactionLog.status, ["pending", "failed"])))
        .returning({ assistantId: taskCompactionLog.assistantId });
      return claimed.length > 0;
    },

    async markReady(row, result: ExtractionResult) {
      await db
        .update(taskCompactionLog)
        .set({
          status: "ready",
          completedAt: new Date(),
          fallbackTier: result.fallbackTier,
          addedEntryCount: result.newEntries.length,
          supersededEntryCount: result.supersessions.length,
          error: null,
        })
        .where(rowMatch(row));
    },

    async markFailed(row, error) {
      await db
        .update(taskCompactionLog)
        .set({
          status: "failed",
          completedAt: new Date(),
          error: truncateError(error),
        })
        .where(rowMatch(row));
    },
  };
}

function rowMatch(row: ExtractionRow) {
  return and(eq(taskCompactionLog.taskId, row.taskId), eq(taskCompactionLog.assistantId, row.assistantId));
}

function truncateError(error: Error): string {
  const msg = `${error.name}: ${error.message}`;
  return msg.length > 2000 ? msg.slice(0, 2000) : msg;
}
