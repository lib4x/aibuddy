import { and, asc, desc, eq, lt, lte, ne } from "drizzle-orm";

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
    inputTokens: row.inputTokens ?? null,
    outputTokens: row.outputTokens ?? null,
    cachedInputTokens: row.cachedInputTokens ?? null,
    modelId: row.modelId ?? null,
    createdAt: new Date(row.createdAt),
  };
}

function parseJsonOrNull(v: string | null | undefined): unknown {
  return v ? JSON.parse(v) : null;
}

export function createTaskCompactionRepository(db: DesktopDatabase): CompactionRepository {
  // Shared boundary lookup + join for both at-or-before reads (rolling floor via
  // {newestFirst,limit:1}; per-turn list via {newestFirst:false}). Only orderBy/limit differ.
  async function summariesAtOrBefore(
    taskId: string,
    beforeAssistantId: string,
    opts: { newestFirst: boolean; limit?: number },
  ): Promise<RollingSummary[]> {
    const boundary = await db
      .select()
      .from(taskMessage)
      .where(and(eq(taskMessage.taskId, taskId), eq(taskMessage.id, beforeAssistantId)))
      .limit(1)
      .then((r) => r[0]);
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
      // task_compaction only holds committed summarizes (inserted on commitSummary success);
      // pending/processing/failed live in task_compaction_log. So the latest summary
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

    async findSummaryAtOrBefore(taskId, beforeAssistantId) {
      // Floor: committed summary whose anchor sits closest at or before the boundary.
      const rows = await summariesAtOrBefore(taskId, beforeAssistantId, { newestFirst: true, limit: 1 });
      return rows[0] ?? null;
    },

    async findSummariesUpTo(taskId, beforeAssistantId) {
      // All committed generations with anchor turn ≤ boundary, oldest→newest (V2 per-turn read).
      return summariesAtOrBefore(taskId, beforeAssistantId, { newestFirst: false });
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
            inputTokens: params.summary.inputTokens ?? null,
            outputTokens: params.summary.outputTokens ?? null,
            cachedInputTokens: params.summary.cachedInputTokens ?? null,
            modelId: params.summary.modelId ?? null,
            createdAt: now,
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
