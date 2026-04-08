import { and, asc, desc, eq, gt } from "drizzle-orm";

import type { CreateTaskInput, MessageData, Task, TaskDetail } from "@zapvol/common";
import type { TaskExecutionData, TaskRepository } from "@zapvol/backend";

import type { DesktopDatabase } from "../db";
import { message, task } from "../db/schemas";

function extractText(parts: unknown[]): string {
  return (parts as Array<{ type: string; text?: string }>)
    .filter((p) => p.type === "text" && typeof p.text === "string")
    .map((p) => p.text!)
    .join(" ")
    .trim();
}

function parseJson(v: string | null | undefined): unknown {
  return v ? JSON.parse(v) : null;
}

function toTask(row: typeof task.$inferSelect): Task {
  return {
    id: row.id,
    title: row.title ?? "",
    messageCount: row.messageCount,
    isRunning: false,
    isPinned: row.isPinned === 1,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function toTaskDetail(row: typeof task.$inferSelect): TaskDetail {
  return {
    id: row.id,
    userId: "local-user",
    projectId: row.projectId,
    title: row.title ?? "",
    messageCount: row.messageCount,
    isActive: row.isActive === 1,
    isPinned: row.isPinned === 1,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    lastMessageAt: row.lastMessageAt ?? undefined,
  };
}

function toMessage(row: typeof message.$inferSelect): MessageData {
  return {
    id: row.id,
    taskId: row.taskId,
    role: row.role as "user" | "assistant",
    parts: parseJson(row.parts) as MessageData["parts"],
    metadata: (parseJson(row.metadata) as MessageData["metadata"]) ?? undefined,
    compaction: (parseJson(row.compression) as MessageData["compaction"]) ?? null,
    sequenceNumber: row.sequenceNumber,
    createdAt: row.createdAt,
  };
}

export function createTaskRepository(db: DesktopDatabase): TaskRepository {
  return {
    async list(_userId, projectId) {
      const rows = db.select().from(task).orderBy(desc(task.updatedAt)).all();
      return rows.map(toTask);
    },

    async get(_userId, taskId) {
      const row = db.select().from(task).where(eq(task.id, taskId)).get();
      if (!row) return null;
      return toTaskDetail(row);
    },

    async create(_userId, data: CreateTaskInput) {
      const now = Date.now();
      const taskId = crypto.randomUUID();
      const title = extractText(data.message.parts).slice(0, 100) || "New Task";

      db.insert(task)
        .values({
          id: taskId,
          title,
          messageCount: 1,
          isActive: 1,
          isPinned: 0,
          createdAt: now,
          updatedAt: now,
          lastMessageAt: now,
          projectId: data.projectId ?? null,
        })
        .run();

      db.insert(message)
        .values({
          id: data.message.id,
          taskId,
          role: data.message.role,
          parts: JSON.stringify(data.message.parts),
          metadata: data.message.metadata ? JSON.stringify(data.message.metadata) : null,
          compression: null,
          sequenceNumber: 1,
          createdAt: now,
        })
        .run();

      return {
        task: { id: taskId, title, createdAt: now, updatedAt: now, messageCount: 1 },
        message: { id: data.message.id, role: data.message.role, sequenceNumber: 1, createdAt: now },
      };
    },

    async update(taskId, data) {
      const now = Date.now();
      const updates: Record<string, unknown> = { updatedAt: now };

      if (data.title !== undefined) updates.title = data.title;
      if (data.isPinned !== undefined) updates.isPinned = data.isPinned ? 1 : 0;
      if (data.projectId !== undefined) updates.projectId = data.projectId;
      if (data.isActive !== undefined) updates.isActive = data.isActive ? 1 : 0;

      db.update(task)
        .set(updates as typeof task.$inferInsert)
        .where(eq(task.id, taskId))
        .run();

      const row = db.select().from(task).where(eq(task.id, taskId)).get()!;
      return toTaskDetail(row);
    },

    async remove(taskId) {
      db.delete(message).where(eq(message.taskId, taskId)).run();
      db.delete(task).where(eq(task.id, taskId)).run();
    },

    async getMessages(taskId, options) {
      const conditions = [eq(message.taskId, taskId)];
      if (options?.afterSequence !== undefined) {
        conditions.push(gt(message.sequenceNumber, options.afterSequence));
      }

      let query = db
        .select()
        .from(message)
        .where(and(...conditions))
        .orderBy(asc(message.sequenceNumber));

      if (options?.limit) {
        query = query.limit(options.limit) as typeof query;
      }

      return query.all().map(toMessage);
    },

    async insertUserMessage(taskId, content, currentMessageCount) {
      const now = Date.now();
      const sequenceNumber = currentMessageCount + 1;

      db.insert(message)
        .values({
          id: crypto.randomUUID(),
          taskId,
          role: "user",
          parts: JSON.stringify([{ type: "text", text: content }]),
          metadata: null,
          compression: null,
          sequenceNumber,
          createdAt: now,
        })
        .run();

      db.update(task)
        .set({ messageCount: sequenceNumber, isActive: 1, lastMessageAt: now, updatedAt: now })
        .where(eq(task.id, taskId))
        .run();

      return { sequenceNumber };
    },

    async persistAssistantMessage(taskId, messageId, text, currentMessageCount) {
      const now = Date.now();
      const sequenceNumber = currentMessageCount + 1;

      db.insert(message)
        .values({
          id: messageId,
          taskId,
          role: "assistant",
          parts: JSON.stringify([{ type: "text", text }]),
          metadata: null,
          compression: null,
          sequenceNumber,
          createdAt: now,
        })
        .run();

      db.update(task)
        .set({ messageCount: sequenceNumber, lastMessageAt: now, updatedAt: now })
        .where(eq(task.id, taskId))
        .run();
    },

    async updateTitle(taskId, title) {
      const now = Date.now();
      db.update(task).set({ title, updatedAt: now }).where(eq(task.id, taskId)).run();
    },

    // ── Execution ──

    async getTaskForExecution(_userId, taskId): Promise<TaskExecutionData | null> {
      const row = db.select().from(task).where(eq(task.id, taskId)).get();
      if (!row) return null;
      return {
        taskId: row.id,
        userId: "local-user",
        messageCount: row.messageCount,
        metadata: row.metadata ? (JSON.parse(row.metadata) as Record<string, unknown>) : null,
      };
    },

    async getTaskById(taskId): Promise<TaskExecutionData | null> {
      const row = db.select().from(task).where(eq(task.id, taskId)).get();
      if (!row) return null;
      return {
        taskId: row.id,
        userId: "local-user",
        messageCount: row.messageCount,
        metadata: row.metadata ? (JSON.parse(row.metadata) as Record<string, unknown>) : null,
      };
    },

    async loadAllMessages(taskId) {
      const rows = db
        .select()
        .from(message)
        .where(eq(message.taskId, taskId))
        .orderBy(asc(message.sequenceNumber))
        .all();
      return rows.map(toMessage);
    },

    async persistInboundUserMessage(taskId, msg, currentMessageCount) {
      const now = Date.now();
      const nextSeq = currentMessageCount + 1;

      // Upsert: insert or update if message ID already exists (e.g. refresh re-send)
      const existing = db.select().from(message).where(eq(message.id, msg.id)).get();
      if (existing) {
        db.update(message)
          .set({ parts: JSON.stringify(msg.parts), metadata: msg.metadata ? JSON.stringify(msg.metadata) : null })
          .where(eq(message.id, msg.id))
          .run();
      } else {
        db.insert(message)
          .values({
            id: msg.id,
            taskId,
            role: msg.role,
            parts: JSON.stringify(msg.parts),
            metadata: msg.metadata ? JSON.stringify(msg.metadata) : null,
            compression: null,
            sequenceNumber: nextSeq,
            createdAt: now,
          })
          .run();
        db.update(task)
          .set({ messageCount: nextSeq, isActive: 1, lastMessageAt: now, updatedAt: now })
          .where(eq(task.id, taskId))
          .run();
      }
    },

    async updateToolInvocations(taskId, messageId, toolInvocations) {
      const existing = db
        .select()
        .from(message)
        .where(and(eq(message.id, messageId), eq(message.taskId, taskId)))
        .get();
      if (!existing || !existing.parts) return;

      const parts = JSON.parse(existing.parts) as Array<{ toolCallId?: string }>;
      const toolMap = new Map(toolInvocations.map((t) => [(t as { toolCallId: string }).toolCallId, t]));
      const updatedParts = parts.map((part) => {
        const matching = part.toolCallId ? toolMap.get(part.toolCallId) : undefined;
        return matching ? { ...part, ...(matching as object) } : part;
      });
      db.update(message)
        .set({ parts: JSON.stringify(updatedParts) })
        .where(eq(message.id, messageId))
        .run();
    },

    async upsertAssistantMessage(taskId, messageId, parts, metadata, currentMessageCount) {
      const existing = db.select().from(message).where(eq(message.id, messageId)).get();
      const isNew = !existing;
      const nextSeq = currentMessageCount + 1;

      if (isNew) {
        db.insert(message)
          .values({
            id: messageId,
            taskId,
            role: "assistant",
            parts: JSON.stringify(parts),
            metadata: JSON.stringify(metadata),
            compression: null,
            sequenceNumber: nextSeq,
            createdAt: Date.now(),
          })
          .run();
      } else {
        db.update(message)
          .set({ parts: JSON.stringify(parts), metadata: JSON.stringify(metadata) })
          .where(eq(message.id, messageId))
          .run();
      }
      return { isNew, messageCount: isNew ? nextSeq : currentMessageCount };
    },

    async updateTaskMetadata(taskId, metadata, messageCount) {
      const now = Date.now();
      db.update(task)
        .set({
          messageCount,
          metadata: JSON.stringify(metadata),
          lastMessageAt: now,
          updatedAt: now,
        })
        .where(eq(task.id, taskId))
        .run();
    },

    async updateMessageCompaction(messageId, compaction) {
      db.update(message)
        .set({ compression: JSON.stringify(compaction) })
        .where(eq(message.id, messageId))
        .run();
    },

    // Desktop: no token tracking needed
    async saveTokenUsage() {},
    async saveSubagentExecutions() {},
  };
}
