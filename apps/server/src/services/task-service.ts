import { and, eq, sql } from "drizzle-orm";

import type { CreateTaskData, CreateTaskInput, MessageData, Task, TaskDetail, UpdateTaskInput } from "@zapvol/common";

import { abortManager } from "@/lib/abort-manager";
import { AppError } from "@/lib/app-error";
import type { Database } from "@/db";
import { message, task } from "@/db/schema";
import { toCreateTaskData, toMessage, toTask, toTaskDetail } from "@/mappers/task-mapper";

export function createTaskService(db: Database) {
  /** Verify task belongs to user, throw NOT_FOUND if not */
  async function assertOwnership(userId: string, taskId: string) {
    const row = await db.query.task.findFirst({
      where: and(eq(task.id, taskId), eq(task.userId, userId)),
    });
    if (!row) throw AppError.notFound("Task not found");
    return row;
  }

  return {
    async list(userId: string, projectId?: string): Promise<Task[]> {
      const conditions = [eq(task.userId, userId)];
      if (projectId) conditions.push(eq(task.projectId, projectId));

      const rows = await db.query.task.findMany({
        where: and(...conditions),
        orderBy: (t, { desc }) => desc(t.updatedAt),
      });

      return rows.map(toTask);
    },

    async get(userId: string, taskId: string): Promise<TaskDetail> {
      const row = await assertOwnership(userId, taskId);
      return toTaskDetail(row);
    },

    async create(userId: string, data: CreateTaskInput): Promise<CreateTaskData> {
      const textContent = extractText(data.message.parts);
      const title = textContent.slice(0, 100) || "Untitled";

      return db.transaction(async (tx) => {
        const [newTask] = await tx
          .insert(task)
          .values({
            userId,
            projectId: data.projectId ?? null,
            title,
            messageCount: 1,
            lastMessageAt: new Date(),
          })
          .returning();

        const [newMessage] = await tx
          .insert(message)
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

    async update(userId: string, taskId: string, data: UpdateTaskInput): Promise<TaskDetail> {
      await assertOwnership(userId, taskId);

      const updates: Record<string, unknown> = { updatedAt: new Date() };
      if (data.title !== undefined) updates.title = data.title;
      if (data.isPinned !== undefined) updates.isPinned = data.isPinned;
      if (data.projectId !== undefined) updates.projectId = data.projectId;

      const [updated] = await db.update(task).set(updates).where(eq(task.id, taskId)).returning();
      return toTaskDetail(updated);
    },

    async remove(userId: string, taskId: string): Promise<void> {
      await assertOwnership(userId, taskId);
      await db.delete(task).where(eq(task.id, taskId));
    },

    async getMessages(
      userId: string,
      taskId: string,
      options?: { limit?: number; afterSequence?: number },
    ): Promise<MessageData[]> {
      await assertOwnership(userId, taskId);

      const limit = options?.limit ?? 50;
      const afterSequence = options?.afterSequence ?? 0;

      const rows = await db.query.message.findMany({
        where: and(
          eq(message.taskId, taskId),
          afterSequence > 0 ? sql`${message.sequenceNumber} > ${afterSequence}` : undefined,
        ),
        orderBy: (m, { asc }) => asc(m.sequenceNumber),
        limit,
      });

      return rows.map(toMessage);
    },

    async abort(userId: string, taskId: string): Promise<void> {
      await assertOwnership(userId, taskId);

      await db.update(task).set({ isActive: false, updatedAt: new Date() }).where(eq(task.id, taskId));

      abortManager.abort(taskId);
    },

    async stream(userId: string, taskId: string, content: string): Promise<{ status: string; sequenceNumber: number }> {
      const existing = await assertOwnership(userId, taskId);

      const nextSeq = existing.messageCount + 1;
      await db.insert(message).values({
        taskId,
        role: "user",
        parts: [{ type: "text", text: content }],
        sequenceNumber: nextSeq,
      });

      await db
        .update(task)
        .set({
          messageCount: nextSeq,
          isActive: true,
          lastMessageAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(task.id, taskId));

      // TODO: integrate with @zapvol/agent-core for streaming response
      return { status: "submitted", sequenceNumber: nextSeq };
    },
  };
}

export type TaskService = ReturnType<typeof createTaskService>;

/** Extract text content from message parts for title generation */
function extractText(parts: unknown[]): string {
  return parts
    .filter((p): p is { type: "text"; text: string } => (p as { type: string }).type === "text")
    .map((p) => p.text)
    .join(" ")
    .trim();
}
