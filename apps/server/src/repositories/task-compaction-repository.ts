import { and, asc, desc, eq, lt, lte, ne } from "drizzle-orm";

import type { RollingSummary, ZapvolMessage } from "@zapvol/common";
import type { CompactionRepository } from "@zapvol/backend";

import type { Database } from "@/db";
import { taskCompaction, taskCompactionLog, taskMessage } from "@/db/schemas";
import { toRollingSummary } from "@/mappers/compaction-mapper";

export function createTaskCompactionRepository(db: Database): CompactionRepository {
  // Shared boundary lookup + join, used by both at-or-before reads (the rolling
  // floor via {newestFirst,limit:1} and the per-turn list via {newestFirst:false}).
  // Only orderBy/limit differ — the boundary/join/where predicate lives here once.
  async function summariesAtOrBefore(
    taskId: string,
    beforeAssistantId: string,
    opts: { newestFirst: boolean; limit?: number },
  ): Promise<RollingSummary[]> {
    const boundary = await db.query.taskMessage.findFirst({
      where: and(eq(taskMessage.taskId, taskId), eq(taskMessage.id, beforeAssistantId)),
    });
    if (!boundary) return [];
    const base = db
      .select({ c: taskCompaction })
      .from(taskCompaction)
      .innerJoin(
        taskMessage,
        and(eq(taskMessage.taskId, taskCompaction.taskId), eq(taskMessage.id, taskCompaction.assistantId)),
      )
      .where(and(eq(taskCompaction.taskId, taskId), lte(taskMessage.sequenceNumber, boundary.sequenceNumber)))
      .orderBy(opts.newestFirst ? desc(taskMessage.sequenceNumber) : asc(taskMessage.sequenceNumber));
    const rows = opts.limit !== undefined ? await base.limit(opts.limit) : await base;
    return rows.map((r) => toRollingSummary(r.c));
  }

  return {
    async findLatestSummary(taskId) {
      // task_compaction only ever holds committed summarizes (a row is inserted only on
      // commitSummary success); pending/processing/failed live in task_compaction_log.
      // So the latest summary = the row with the highest id for this task.
      const row = await db.query.taskCompaction.findFirst({
        where: eq(taskCompaction.taskId, taskId),
        orderBy: (d, { desc }) => desc(d.id),
      });
      return row ? toRollingSummary(row) : null;
    },

    async findSummaryAtOrBefore(taskId, beforeAssistantId) {
      // Floor: the committed summary whose anchor turn sits closest at or before the
      // boundary (newest-first, limit 1). An uncommitted target yields an older one.
      const rows = await summariesAtOrBefore(taskId, beforeAssistantId, { newestFirst: true, limit: 1 });
      return rows[0] ?? null;
    },

    async findSummariesUpTo(taskId, beforeAssistantId) {
      // All committed generations with anchor turn ≤ boundary, oldest→newest (V2 per-turn read).
      return summariesAtOrBefore(taskId, beforeAssistantId, { newestFirst: false });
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
            inputTokens: params.summary.inputTokens ?? null,
            outputTokens: params.summary.outputTokens ?? null,
            cachedInputTokens: params.summary.cachedInputTokens ?? null,
            modelId: params.summary.modelId ?? null,
          })
          .returning();

        // 2. Mark the summarization job ready.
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
