import { and, desc, eq, gte, isNull, sql } from "drizzle-orm";

import type { TaskRating, TaskRatingInput } from "@aibuddy/common";

import { type TaskRatingResult } from "@/lib/task-rating-target";
import type { Database } from "@/db";
import { task, taskExecution, taskMessage, taskRating } from "@/db/schemas";

export interface TaskActivityRepository {
  start(taskId: string, messageId: string): Promise<string>;
  heartbeat(id: string): Promise<void>;
  hasFreshExecution(taskId: string, since: Date): Promise<boolean>;
  finish(id: string, endedAt: Date): Promise<void>;
  interrupt(taskId: string): Promise<void>;
  get(
    taskId: string,
    userId: string,
  ): Promise<{
    intervals: Array<{
      id: string;
      messageId: string;
      startedAt: Date;
      heartbeatAt: Date;
      endedAt: Date | null;
      endReason: string | null;
    }>;
    latestResult: TaskRatingResult | null;
    rating: TaskRating | null;
    timingPartial: boolean;
  }>;
  saveRating(taskId: string, userId: string, input: TaskRatingInput): Promise<boolean>;
  clearRating(taskId: string, userId: string): Promise<void>;
}
export function createTaskActivityRepository(db: Database): TaskActivityRepository {
  return {
    async start(taskId, messageId) {
      return db.transaction(async (tx) => {
        await tx.select({ id: task.id }).from(task).where(eq(task.id, taskId)).for("update");
        // Any abandoned run stops at its last confirmed heartbeat, never at restart time.
        await tx
          .update(taskExecution)
          .set({ endedAt: taskExecution.heartbeatAt, endReason: "interrupted" })
          .where(and(eq(taskExecution.taskId, taskId), isNull(taskExecution.endedAt)));
        const [row] = await tx.insert(taskExecution).values({ taskId, messageId }).returning({ id: taskExecution.id });
        return row.id;
      });
    },
    async heartbeat(id) {
      await db
        .update(taskExecution)
        .set({ heartbeatAt: new Date() })
        .where(and(eq(taskExecution.id, id), isNull(taskExecution.endedAt)));
    },
    async hasFreshExecution(taskId, since) {
      const rows = await db
        .select({ id: taskExecution.id })
        .from(taskExecution)
        .where(
          and(eq(taskExecution.taskId, taskId), isNull(taskExecution.endedAt), gte(taskExecution.heartbeatAt, since)),
        )
        .limit(1);
      return rows.length > 0;
    },
    async finish(id, endedAt) {
      const row = await db.query.taskExecution.findFirst({ where: eq(taskExecution.id, id) });
      if (!row) return;
      const host = await db.query.task.findFirst({ where: eq(task.id, row.taskId) });
      const endReason = host?.awaitingUserInputAt
        ? "waiting"
        : host?.isActive
          ? "failed"
          : (host?.lastFinishReason ?? "failed");
      await db
        .update(taskExecution)
        .set({ endedAt, heartbeatAt: endedAt, endReason })
        .where(and(eq(taskExecution.id, id), isNull(taskExecution.endedAt)));
    },
    async interrupt(taskId) {
      await db
        .update(taskExecution)
        .set({ endedAt: taskExecution.heartbeatAt, endReason: "interrupted" })
        .where(and(eq(taskExecution.taskId, taskId), isNull(taskExecution.endedAt)));
    },
    async get(taskId, userId) {
      const [intervals, ratings, missing, messages] = await Promise.all([
        db
          .select()
          .from(taskExecution)
          .where(eq(taskExecution.taskId, taskId))
          .orderBy(desc(taskExecution.startedAt), desc(taskExecution.id)),
        db
          .select({
            score: taskRating.score,
            allowTaskDataUsage: taskRating.allowTaskDataUsage,
            reasons: taskRating.reasons,
            comment: taskRating.comment,
            executionId: taskRating.executionId,
            updatedAt: taskRating.updatedAt,
            endedAt: taskExecution.endedAt,
            messageId: taskRating.messageId,
            resultAt: taskRating.resultAt,
            executionMessageId: taskExecution.messageId,
          })
          .from(taskRating)
          .leftJoin(taskExecution, eq(taskExecution.id, taskRating.executionId))
          .where(and(eq(taskRating.taskId, taskId), eq(taskRating.userId, userId))),
        db
          .select({ id: taskMessage.id })
          .from(taskMessage)
          .where(
            and(
              eq(taskMessage.taskId, taskId),
              eq(taskMessage.role, "assistant"),
              sql`not exists (select 1 from ${taskExecution} where ${taskExecution.taskId} = ${taskMessage.taskId} and ${taskExecution.messageId} = ${taskMessage.id}::text)`,
            ),
          )
          .limit(1),
        db
          .select()
          .from(taskMessage)
          .where(and(eq(taskMessage.taskId, taskId), eq(taskMessage.role, "assistant")))
          .orderBy(desc(taskMessage.sequenceNumber))
          .limit(1),
      ]);
      const rating = ratings[0];
      return {
        intervals,
        latestResult: toRatingResult(messages[0]),
        timingPartial: missing.length > 0,
        rating: rating
          ? {
              score: rating.score,
              allowTaskDataUsage: rating.allowTaskDataUsage,
              reasons: rating.reasons,
              comment: rating.comment,
              executionId: rating.executionId,
              messageId: rating.messageId ?? rating.executionMessageId ?? null,
              ratedExecutionEndedAt: (rating.resultAt ?? rating.endedAt)?.getTime() ?? 0,
              updatedAt: rating.updatedAt.getTime(),
            }
          : null,
      };
    },
    async saveRating(taskId, userId, input) {
      return db.transaction(async (tx) => {
        const [host] = await tx
          .select()
          .from(task)
          .where(and(eq(task.id, taskId), eq(task.userId, userId)))
          .for("update");
        if (!host) return false;
        const [message] = await tx
          .select()
          .from(taskMessage)
          .where(and(eq(taskMessage.taskId, taskId), eq(taskMessage.role, "assistant")))
          .orderBy(desc(taskMessage.sequenceNumber))
          .limit(1);
        const result = toRatingResult(message);
        if (input.messageId !== null && result?.id !== input.messageId) return false;
        const [latest] = await tx
          .select()
          .from(taskExecution)
          .where(eq(taskExecution.taskId, taskId))
          .orderBy(desc(taskExecution.startedAt), desc(taskExecution.id))
          .limit(1);
        const executionId = latest?.endReason === "completed" && latest.messageId === result?.id ? latest.id : null;
        if (input.messageId !== null && executionId !== input.executionId) return false;
        const values = {
          ...input,
          executionId,
          messageId: result?.id ?? null,
          resultAt: new Date(result?.completedAt ?? host.updatedAt.getTime()),
        };
        await tx
          .insert(taskRating)
          .values({ taskId, userId, ...values })
          .onConflictDoUpdate({ target: taskRating.taskId, set: { ...values, userId, updatedAt: new Date() } });
        return true;
      });
    },
    async clearRating(taskId, userId) {
      await db.delete(taskRating).where(and(eq(taskRating.taskId, taskId), eq(taskRating.userId, userId)));
    },
  };
}

function toRatingResult(message: typeof taskMessage.$inferSelect | undefined): TaskRatingResult | null {
  if (!message || !Array.isArray(message.parts) || message.parts.length === 0) return null;
  const metadata =
    message.metadata && typeof message.metadata === "object" ? (message.metadata as Record<string, unknown>) : {};
  return {
    id: message.id,
    completedAt: typeof metadata.completedAt === "number" ? metadata.completedAt : message.createdAt.getTime(),
    finishReason: typeof metadata.finishReason === "string" ? metadata.finishReason : null,
  };
}
