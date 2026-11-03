import { and, asc, count, desc, eq, sql } from "drizzle-orm";

import type { Database } from "@/db";
import { delivery, deliveryArtifact, task, taskMessage, taskStepInfo } from "@/db/schemas";

export interface EvaluationSourceData {
  task: { id: string; isActive: boolean; lastFinishReason: string | null };
  messages: { id: string; role: string; parts: unknown; sequenceNumber: number; feedback: string | null }[];
  failures: { id: string; messageId: string | null; stepIndex: number; finishReason: string | null }[];
  deliveries: { id: string; summary: string; paths: unknown }[];
  artifacts: { id: string; path: string; size: number; lastDeliveryId: string; lastDeliveredAt?: Date }[];
  omitted: boolean;
}

export interface TaskEvaluationEvidenceRepository {
  findSources(taskId: string): Promise<EvaluationSourceData | null>;
}

export function createTaskEvaluationEvidenceRepository(db: Database): TaskEvaluationEvidenceRepository {
  return {
    async findSources(taskId) {
      return db.transaction(async (tx) => {
        // One consistent read: source records must belong to the same task snapshot.
        await tx.execute(sql`SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY`);
        const [owner] = await tx
          .select({
            id: task.id,
            userId: task.userId,
            isActive: task.isActive,
            lastFinishReason: task.lastFinishReason,
          })
          .from(task)
          .where(eq(task.id, taskId));
        if (!owner) return null;
        const messageFields = {
          id: taskMessage.id,
          role: taskMessage.role,
          parts: taskMessage.parts,
          sequenceNumber: taskMessage.sequenceNumber,
          feedback: taskMessage.feedback,
        };
        const [first, last, totals, failures, deliveries, artifacts] = await Promise.all([
          tx
            .select(messageFields)
            .from(taskMessage)
            .where(eq(taskMessage.taskId, taskId))
            .orderBy(asc(taskMessage.sequenceNumber), asc(taskMessage.id))
            .limit(100),
          tx
            .select(messageFields)
            .from(taskMessage)
            .where(eq(taskMessage.taskId, taskId))
            .orderBy(desc(taskMessage.sequenceNumber), desc(taskMessage.id))
            .limit(100),
          tx.select({ value: count() }).from(taskMessage).where(eq(taskMessage.taskId, taskId)),
          tx
            .select({
              id: taskStepInfo.id,
              messageId: taskStepInfo.messageId,
              stepIndex: taskStepInfo.stepIndex,
              finishReason: taskStepInfo.finishReason,
            })
            .from(taskStepInfo)
            .where(
              and(
                eq(taskStepInfo.taskId, taskId),
                sql`${taskStepInfo.finishReason} IN ('error', 'content-filter', 'length')`,
              ),
            )
            .orderBy(asc(taskStepInfo.stepIndex), asc(taskStepInfo.id))
            .limit(101),
          tx
            .select({ id: delivery.id, summary: delivery.summary, paths: delivery.paths })
            .from(delivery)
            .where(and(eq(delivery.hostId, taskId), eq(delivery.userId, owner.userId)))
            .orderBy(desc(delivery.deliveredAt), asc(delivery.id))
            .limit(51),
          tx
            .select({
              id: deliveryArtifact.id,
              path: deliveryArtifact.path,
              size: deliveryArtifact.size,
              lastDeliveryId: deliveryArtifact.lastDeliveryId,
              lastDeliveredAt: deliveryArtifact.lastDeliveredAt,
            })
            .from(deliveryArtifact)
            .where(and(eq(deliveryArtifact.hostId, taskId), eq(deliveryArtifact.userId, owner.userId)))
            .orderBy(desc(deliveryArtifact.lastDeliveredAt), asc(deliveryArtifact.id))
            .limit(101),
        ]);
        const messages = [...new Map([...first, ...last].map((m) => [m.id, m])).values()].sort(
          (a, b) => a.sequenceNumber - b.sequenceNumber || a.id.localeCompare(b.id),
        );
        return {
          task: { id: owner.id, isActive: owner.isActive, lastFinishReason: owner.lastFinishReason },
          messages,
          failures: failures.slice(0, 100),
          deliveries: deliveries.slice(0, 50),
          artifacts: artifacts.slice(0, 100),
          omitted:
            totals[0].value > messages.length ||
            failures.length > 100 ||
            deliveries.length > 50 ||
            artifacts.length > 100,
        };
      });
    },
  };
}
