import { and, eq, sql } from "drizzle-orm";

import type { CreateTaskInput } from "@zapvol/common";
import type { TaskRepository } from "@zapvol/backend";

import { createLogger } from "@/lib/logger";
import type { Database } from "@/db";
import { agentExecution, task, taskMessage, taskTokenUsage } from "@/db/schemas";
import { toCreateTaskData, toMessage, toTask, toTaskDetail } from "@/mappers/task-mapper";

const log = createLogger("task-repository");

export function createTaskRepository(db: Database): TaskRepository {
  return {
    async list(userId, projectId) {
      const conditions = [eq(task.userId, userId)];
      if (projectId) conditions.push(eq(task.projectId, projectId));

      const rows = await db.query.task.findMany({
        where: and(...conditions),
        orderBy: (t, { desc }) => desc(t.updatedAt),
      });

      return rows.map(toTask);
    },

    async get(userId, taskId) {
      const row = await db.query.task.findFirst({
        where: and(eq(task.id, taskId), eq(task.userId, userId)),
      });
      if (!row) return null;
      return toTaskDetail(row);
    },

    async create(userId, data: CreateTaskInput) {
      return db.transaction(async (tx) => {
        const [newTask] = await tx
          .insert(task)
          .values({
            userId,
            projectId: data.projectId ?? null,
            messageCount: 1,
            lastMessageAt: new Date(),
          })
          .returning();

        const [newMessage] = await tx
          .insert(taskMessage)
          .values({
            id: data.message.id,
            taskId: newTask.id,
            role: data.message.role,
            parts: data.message.parts,
            metadata: data.message.metadata ?? null,
            sequenceNumber: 1,
          })
          .returning();

        return toCreateTaskData(newTask, newMessage);
      });
    },

    async update(taskId, data) {
      const updates: Record<string, unknown> = { updatedAt: new Date() };
      if (data.title !== undefined) updates.title = data.title;
      if (data.isPinned !== undefined) updates.isPinned = data.isPinned;
      if (data.projectId !== undefined) updates.projectId = data.projectId;
      if (data.isActive !== undefined) updates.isActive = data.isActive;

      const [updated] = await db.update(task).set(updates).where(eq(task.id, taskId)).returning();
      return toTaskDetail(updated);
    },

    async remove(taskId) {
      await db.delete(task).where(eq(task.id, taskId));
    },

    async getMessages(taskId, options) {
      const limit = options?.limit ?? 50;
      const afterSequence = options?.afterSequence ?? 0;

      const rows = await db.query.taskMessage.findMany({
        where: and(
          eq(taskMessage.taskId, taskId),
          afterSequence > 0 ? sql`${taskMessage.sequenceNumber} > ${afterSequence}` : undefined,
        ),
        orderBy: (m, { asc }) => asc(m.sequenceNumber),
        limit,
      });

      return rows.map(toMessage);
    },

    async insertUserMessage(taskId, content, currentMessageCount) {
      const nextSeq = currentMessageCount + 1;
      await db.insert(taskMessage).values({
        taskId,
        role: "user",
        parts: [{ type: "text", text: content }],
        sequenceNumber: nextSeq,
      });

      await db
        .update(task)
        .set({ messageCount: nextSeq, isActive: true, lastMessageAt: new Date(), updatedAt: new Date() })
        .where(eq(task.id, taskId));

      return { sequenceNumber: nextSeq };
    },

    async persistAssistantMessage(taskId, messageId, text, currentMessageCount) {
      const nextSeq = currentMessageCount + 1;

      await db.insert(taskMessage).values({
        id: messageId,
        taskId,
        role: "assistant",
        parts: [{ type: "text", text }],
        sequenceNumber: nextSeq,
      });

      await db
        .update(task)
        .set({ messageCount: nextSeq, lastMessageAt: new Date(), updatedAt: new Date() })
        .where(eq(task.id, taskId));
    },

    async updateTitle(taskId, title) {
      await db.update(task).set({ title, updatedAt: new Date() }).where(eq(task.id, taskId));
    },

    // ── Execution ──

    async getTaskForExecution(userId, taskId) {
      const row = await db.query.task.findFirst({
        where: and(eq(task.id, taskId), eq(task.userId, userId)),
      });
      if (!row) return null;
      return {
        taskId: row.id,
        userId: row.userId,
        messageCount: row.messageCount,
        metadata: row.metadata as Record<string, unknown> | null,
      };
    },

    async getTaskById(taskId) {
      const row = await db.query.task.findFirst({ where: eq(task.id, taskId) });
      if (!row) return null;
      return {
        taskId: row.id,
        userId: row.userId,
        messageCount: row.messageCount,
        metadata: row.metadata as Record<string, unknown> | null,
      };
    },

    async loadAllMessages(taskId) {
      const rows = await db.query.taskMessage.findMany({
        where: eq(taskMessage.taskId, taskId),
        orderBy: (m, { asc }) => asc(m.sequenceNumber),
      });
      return rows.map(toMessage);
    },

    async persistInboundUserMessage(taskId, msg, currentMessageCount) {
      const nextSeq = currentMessageCount + 1;
      await db
        .insert(taskMessage)
        .values({
          id: msg.id,
          taskId,
          role: msg.role,
          parts: msg.parts,
          metadata: msg.metadata ?? null,
          sequenceNumber: nextSeq,
        })
        .onConflictDoUpdate({ target: taskMessage.id, set: { parts: msg.parts, metadata: msg.metadata ?? null } });
      await db
        .update(task)
        .set({ messageCount: nextSeq, isActive: true, lastMessageAt: new Date(), updatedAt: new Date() })
        .where(eq(task.id, taskId));
    },

    async updateToolInvocations(taskId, messageId, toolInvocations) {
      const existingMsg = await db.query.taskMessage.findFirst({
        where: and(eq(taskMessage.id, messageId), eq(taskMessage.taskId, taskId)),
      });
      if (!existingMsg) {
        log.warn("tool_msg_not_found", { taskId, messageId });
        return;
      }
      const toolMap = new Map(toolInvocations.map((t) => [(t as { toolCallId: string }).toolCallId, t]));
      const updatedParts = (existingMsg.parts as unknown[]).map((part) => {
        const p = part as { toolCallId?: string };
        const matching = p.toolCallId ? toolMap.get(p.toolCallId) : undefined;
        return matching ? { ...(part as object), ...(matching as object) } : part;
      });
      await db.update(taskMessage).set({ parts: updatedParts }).where(eq(taskMessage.id, messageId));
    },

    async upsertAssistantMessage(taskId, messageId, parts, metadata, totalUsage, currentMessageCount) {
      const existing = await db.query.taskMessage.findFirst({ where: eq(taskMessage.id, messageId) });
      const isNew = !existing;
      const nextSeq = currentMessageCount + 1;
      if (isNew) {
        await db
          .insert(taskMessage)
          .values({ id: messageId, taskId, role: "assistant", parts, metadata, totalUsage, sequenceNumber: nextSeq });
      } else {
        await db.update(taskMessage).set({ parts, metadata, totalUsage }).where(eq(taskMessage.id, messageId));
      }
      return { isNew, messageCount: isNew ? nextSeq : currentMessageCount };
    },

    async updateTaskMetadata(taskId, metadata, messageCount) {
      const now = new Date();
      await db
        .update(task)
        .set({ messageCount, metadata, lastMessageAt: now, updatedAt: now })
        .where(eq(task.id, taskId));
    },

    async updateMessageCompaction(messageId, compaction) {
      await db.update(taskMessage).set({ compression: compaction }).where(eq(taskMessage.id, messageId));
    },

    async saveTokenUsage(taskId, messageId, stepUsages) {
      if (stepUsages.length === 0) return;
      try {
        await db.insert(taskTokenUsage).values(
          stepUsages.map((step) => ({
            taskId,
            messageId,
            model: "",
            totalTokens: step.usage.totalTokens ?? 0,
            inputTokens: step.usage.inputTokens ?? 0,
            outputTokens: step.usage.outputTokens ?? 0,
            stepIndex: step.stepIndex,
            finishReason: step.finishReason,
          })),
        );
      } catch (error) {
        log.error("token_usage.save_failed", { taskId, error });
      }
    },

    async saveSubagentExecutions(taskId, userId, messageId, executions) {
      if (executions.length === 0) return;
      try {
        await db.insert(agentExecution).values(
          executions.map((exec) => ({
            taskId,
            userId,
            messageId,
            agentType: exec.def.type,
            modelId: exec.def.modelId,
            toolCallId: exec.toolCallId,
            description: exec.description,
            instructions: exec.def.instructions ?? null,
            steps: exec.steps,
            inputTokens: exec.usage.inputTokens ?? 0,
            outputTokens: exec.usage.outputTokens ?? 0,
            totalTokens: exec.usage.totalTokens ?? 0,
            status: exec.status,
            startedAt: new Date(exec.startedAt),
            completedAt: new Date(exec.completedAt),
          })),
        );
      } catch (error) {
        log.error("subagent.save_failed", { taskId, error });
      }
    },
  };
}
