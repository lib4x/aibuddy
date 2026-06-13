import { and, eq, lt, ne } from "drizzle-orm";

import type { ZapvolMessage } from "@zapvol/common";
import type { CompactionRepository } from "@zapvol/backend";

import type { Database } from "@/db";
import { taskCompaction, taskCompactionLog, taskMessage } from "@/db/schemas";
import { toRollingSummary } from "@/mappers/compaction-mapper";

export function createTaskCompactionRepository(db: Database): CompactionRepository {
  return {
    async findLatestReadySummary(taskId) {
      // task_compaction only ever holds READY folds (a row is inserted only on
      // commitSummary success); pending/processing/failed live in task_compaction_log.
      // So "latest ready" = the row with the highest id for this task.
      const row = await db.query.taskCompaction.findFirst({
        where: eq(taskCompaction.taskId, taskId),
        orderBy: (d, { desc }) => desc(d.id),
      });
      return row ? toRollingSummary(row) : null;
    },

    async findTurnMessages(taskId, assistantId) {
      // 1) The assistant message itself.
      const assistant = await db.query.taskMessage.findFirst({
        where: and(eq(taskMessage.taskId, taskId), eq(taskMessage.id, assistantId), eq(taskMessage.role, "assistant")),
      });
      if (!assistant) return null;

      // 2) The non-meta message immediately preceding it (the user prompt /
      //    tool result / nudge that triggered this assistant turn).
      const prev = await db.query.taskMessage.findFirst({
        where: and(
          eq(taskMessage.taskId, taskId),
          lt(taskMessage.sequenceNumber, assistant.sequenceNumber),
          ne(taskMessage.role, "meta"),
        ),
        orderBy: (m, { desc }) => desc(m.sequenceNumber),
      });

      const rows = prev ? [prev, assistant] : [assistant];
      // Row → ZapvolMessage: parts/metadata stored as JSONB matches runtime shape;
      // role narrowed by the queries above (meta excluded for prev, "assistant" for itself).
      return rows.map((r) => ({
        id: r.id,
        role: r.role as ZapvolMessage["role"],
        parts: r.parts,
        metadata: r.metadata,
      })) as ZapvolMessage[];
    },

    async commitSummary(taskId, params) {
      const now = new Date();
      return await db.transaction(async (tx) => {
        // 1. INSERT the new rolling-summary generation (append-only).
        const [row] = await tx
          .insert(taskCompaction)
          .values({
            taskId,
            assistantId: params.summary.assistantId,
            payload: params.summary.payload,
            fallbackTier: params.summary.fallbackTier,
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
      // Look up sequence number of the target assistant message.
      const current = await db.query.taskMessage.findFirst({
        where: and(eq(taskMessage.taskId, taskId), eq(taskMessage.id, assistantId), eq(taskMessage.role, "assistant")),
      });
      if (!current) return null;

      // Previous assistant message in the same task (greatest seq < current).
      const prev = await db.query.taskMessage.findFirst({
        where: and(
          eq(taskMessage.taskId, taskId),
          eq(taskMessage.role, "assistant"),
          lt(taskMessage.sequenceNumber, current.sequenceNumber),
        ),
        orderBy: (m, { desc }) => desc(m.sequenceNumber),
      });
      return prev?.id ?? null;
    },
  };
}
