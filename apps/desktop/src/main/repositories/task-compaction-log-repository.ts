import { and, eq, inArray, sql } from "drizzle-orm";

import type {
  ExtractionResult,
  ExtractionRow,
  ExtractionStatus,
  FallbackTier,
} from "@zapvol/common";
import type { ExtractionJobRepository } from "@zapvol/backend";

import type { DesktopDatabase } from "../db";
import { taskCompactionLog } from "../db/schemas";

type TaskCompactionLogRow = typeof taskCompactionLog.$inferSelect;

function toExtractionRow(row: TaskCompactionLogRow): ExtractionRow {
  return {
    taskId: row.taskId,
    assistantId: row.assistantId,
    status: row.status as ExtractionStatus,
    fallbackTier: (row.fallbackTier as FallbackTier | null) ?? null,
    enqueuedAt: new Date(row.enqueuedAt),
    processingAt: row.processingAt != null ? new Date(row.processingAt) : null,
    completedAt: row.completedAt != null ? new Date(row.completedAt) : null,
    attemptCount: row.attemptCount,
    error: row.error ?? null,
    addedEntryCount: row.addedEntryCount ?? null,
    supersededEntryCount: row.supersededEntryCount ?? null,
  };
}

function truncateError(error: Error): string {
  const msg = `${error.name}: ${error.message}`;
  return msg.length > 2000 ? msg.slice(0, 2000) : msg;
}

function rowMatch(row: ExtractionRow) {
  return and(eq(taskCompactionLog.taskId, row.taskId), eq(taskCompactionLog.assistantId, row.assistantId));
}

export function createTaskCompactionLogRepository(db: DesktopDatabase): ExtractionJobRepository {
  return {
    async upsertJob(taskId, assistantId) {
      const inserted = await db
        .insert(taskCompactionLog)
        .values({
          taskId,
          assistantId,
          status: "pending",
          enqueuedAt: Date.now(),
        })
        .onConflictDoNothing()
        .returning();

      if (inserted[0]) return toExtractionRow(inserted[0]);

      const existing = await db
        .select()
        .from(taskCompactionLog)
        .where(and(eq(taskCompactionLog.taskId, taskId), eq(taskCompactionLog.assistantId, assistantId)))
        .limit(1)
        .then((r) => r[0]);
      if (!existing) throw new Error("upsertJob: row missing after conflict");
      return toExtractionRow(existing);
    },

    async findJobByAssistantId(taskId, assistantId) {
      const row = await db
        .select()
        .from(taskCompactionLog)
        .where(and(eq(taskCompactionLog.taskId, taskId), eq(taskCompactionLog.assistantId, assistantId)))
        .limit(1)
        .then((r) => r[0]);
      return row ? toExtractionRow(row) : null;
    },

    async markPending(row) {
      await db
        .update(taskCompactionLog)
        .set({ status: "pending", processingAt: null })
        .where(rowMatch(row));
    },

    async markProcessing(row) {
      // CAS — desktop has inline single-process worker so the race window is
      // narrow, but the contract stays consistent with the PG impl so server
      // and desktop tests/runner share the same semantics.
      const claimed = await db
        .update(taskCompactionLog)
        .set({
          status: "processing",
          processingAt: Date.now(),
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
          completedAt: Date.now(),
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
          completedAt: Date.now(),
          error: truncateError(error),
        })
        .where(rowMatch(row));
    },
  };
}
