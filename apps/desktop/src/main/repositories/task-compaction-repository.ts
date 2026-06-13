import { and, desc, eq, lt, ne } from "drizzle-orm";

import type { FallbackTier, RollingSummary, RollingSummaryPayload, ZapvolMessage } from "@zapvol/common";
import type { CompactionRepository } from "@zapvol/backend";

import type { DesktopDatabase } from "../db";
import { taskCompaction, taskCompactionLog, taskMessage } from "../db/schemas";

type TaskCompactionRow = typeof taskCompaction.$inferSelect;

function toRollingSummary(row: TaskCompactionRow): RollingSummary {
  return {
    id: row.id,
    taskId: row.taskId,
    assistantId: row.assistantId,
    payload: JSON.parse(row.payload) as RollingSummaryPayload,
    fallbackTier: (row.fallbackTier as FallbackTier | null) ?? null,
    createdAt: new Date(row.createdAt),
  };
}

function parseJsonOrNull(v: string | null | undefined): unknown {
  return v ? JSON.parse(v) : null;
}

export function createTaskCompactionRepository(db: DesktopDatabase): CompactionRepository {
  return {
    async findLatestReadySummary(taskId) {
      // task_compaction only holds READY folds (inserted on commitSummary success);
      // pending/processing/failed live in task_compaction_log. So "latest ready"
      // = the highest-id row for this task.
      const row = await db
        .select()
        .from(taskCompaction)
        .where(eq(taskCompaction.taskId, taskId))
        .orderBy(desc(taskCompaction.id))
        .limit(1)
        .then((r) => r[0]);
      return row ? toRollingSummary(row) : null;
    },

    async findTurnMessages(taskId, assistantId) {
      const assistant = await db
        .select()
        .from(taskMessage)
        .where(and(eq(taskMessage.taskId, taskId), eq(taskMessage.id, assistantId), eq(taskMessage.role, "assistant")))
        .limit(1)
        .then((r) => r[0]);
      if (!assistant) return null;

      const prev = await db
        .select()
        .from(taskMessage)
        .where(
          and(
            eq(taskMessage.taskId, taskId),
            lt(taskMessage.sequenceNumber, assistant.sequenceNumber),
            ne(taskMessage.role, "meta"),
          ),
        )
        .orderBy(desc(taskMessage.sequenceNumber))
        .limit(1)
        .then((r) => r[0]);

      const rows = prev ? [prev, assistant] : [assistant];
      // `parts` must be an array in ZapvolMessage shape — never null/undefined.
      // Empty array is a safer fallback than null for downstream consumers
      // (toModelMessages, message renderers) that don't null-check.
      return rows.map((r) => ({
        id: r.id,
        role: r.role as ZapvolMessage["role"],
        parts: (parseJsonOrNull(r.parts) ?? []) as ZapvolMessage["parts"],
        metadata: parseJsonOrNull(r.metadata) as ZapvolMessage["metadata"],
      })) as ZapvolMessage[];
    },

    async commitSummary(taskId, params) {
      const now = Date.now();
      return await db.transaction(async (tx) => {
        // 1. INSERT the new rolling-summary generation (append-only).
        const [row] = await tx
          .insert(taskCompaction)
          .values({
            taskId,
            assistantId: params.summary.assistantId,
            payload: JSON.stringify(params.summary.payload),
            fallbackTier: params.summary.fallbackTier,
            createdAt: now,
          })
          .returning();

        // 2. Mark the fold job ready.
        await tx
          .update(taskCompactionLog)
          .set({
            status: "ready",
            completedAt: now,
            fallbackTier: params.summary.fallbackTier,
            error: null,
          })
          .where(
            and(
              eq(taskCompactionLog.taskId, params.jobRow.taskId),
              eq(taskCompactionLog.assistantId, params.jobRow.assistantId),
            ),
          );

        return { summary: toRollingSummary(row) };
      });
    },

    async findPrevAssistantId(taskId, assistantId) {
      const current = await db
        .select()
        .from(taskMessage)
        .where(and(eq(taskMessage.taskId, taskId), eq(taskMessage.id, assistantId), eq(taskMessage.role, "assistant")))
        .limit(1)
        .then((r) => r[0]);
      if (!current) return null;

      const prev = await db
        .select()
        .from(taskMessage)
        .where(
          and(
            eq(taskMessage.taskId, taskId),
            eq(taskMessage.role, "assistant"),
            lt(taskMessage.sequenceNumber, current.sequenceNumber),
          ),
        )
        .orderBy(desc(taskMessage.sequenceNumber))
        .limit(1)
        .then((r) => r[0]);
      return prev?.id ?? null;
    },
  };
}
