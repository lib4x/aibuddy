import { and, asc, desc, eq, gt } from "drizzle-orm";
import { ipcMain } from "electron";

import type { CreateTaskData, CreateTaskInput, Task, TaskDetail, UpdateTaskInput } from "@zapvol/common";

import type { DesktopDatabase } from "../db";
import { message, task } from "../db/schema";

function serializeJson(v: unknown): string {
  return JSON.stringify(v);
}

function parseJson(t: string | null | undefined): unknown {
  return t ? JSON.parse(t) : null;
}

/** Extract text content from message parts for title generation */
function extractText(parts: unknown[]): string {
  return (parts as Array<{ type: string; text?: string }>)
    .filter((p) => p.type === "text" && typeof p.text === "string")
    .map((p) => p.text!)
    .join(" ")
    .trim();
}

export function registerTaskHandlers(db: DesktopDatabase) {
  ipcMain.handle("task:list", async (_event, _projectId?: string) => {
    const rows = db.select().from(task).orderBy(desc(task.updatedAt)).all();

    return rows.map(
      (r): Task => ({
        id: r.id,
        title: r.title ?? "",
        messageCount: r.messageCount,
        isRunning: false,
        isPinned: r.isPinned === 1,
        createdAt: r.createdAt,
        updatedAt: r.updatedAt,
      }),
    );
  });

  ipcMain.handle("task:create", async (_event, data: CreateTaskInput): Promise<CreateTaskData> => {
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
        parts: serializeJson(data.message.parts),
        metadata: data.message.metadata ? serializeJson(data.message.metadata) : null,
        compression: null,
        sequenceNumber: 1,
        createdAt: now,
      })
      .run();

    return {
      task: {
        id: taskId,
        title,
        createdAt: now,
        updatedAt: now,
        messageCount: 1,
      },
      message: {
        id: data.message.id,
        role: data.message.role,
        sequenceNumber: 1,
        createdAt: now,
      },
    };
  });

  ipcMain.handle("task:get", async (_event, id: string): Promise<TaskDetail | null> => {
    const row = db.select().from(task).where(eq(task.id, id)).get();
    if (!row) return null;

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
  });

  ipcMain.handle("task:update", async (_event, id: string, data: UpdateTaskInput): Promise<TaskDetail | null> => {
    const now = Date.now();
    const updates: Record<string, unknown> = { updatedAt: now };

    if (data.title !== undefined) updates.title = data.title;
    if (data.isPinned !== undefined) updates.isPinned = data.isPinned ? 1 : 0;
    if (data.projectId !== undefined) updates.projectId = data.projectId;

    db.update(task)
      .set(updates as typeof task.$inferInsert)
      .where(eq(task.id, id))
      .run();

    // Return updated task
    const row = db.select().from(task).where(eq(task.id, id)).get();
    if (!row) return null;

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
  });

  ipcMain.handle("task:remove", async (_event, id: string) => {
    db.delete(message).where(eq(message.taskId, id)).run();
    db.delete(task).where(eq(task.id, id)).run();
  });

  ipcMain.handle(
    "task:getMessages",
    async (_event, id: string, options?: { limit?: number; afterSequence?: number }) => {
      const conditions = [eq(message.taskId, id)];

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

      const rows = query.all();

      return rows.map((r) => ({
        id: r.id,
        taskId: r.taskId,
        role: r.role,
        parts: parseJson(r.parts),
        metadata: parseJson(r.metadata),
        compression: parseJson(r.compression),
        sequenceNumber: r.sequenceNumber,
        createdAt: r.createdAt,
      }));
    },
  );

  ipcMain.handle("task:stream", async (_event, id: string, content: string) => {
    const now = Date.now();
    const messageId = crypto.randomUUID();

    // Get current message count
    const row = db.select({ messageCount: task.messageCount }).from(task).where(eq(task.id, id)).get();
    const currentCount = row?.messageCount ?? 0;
    const sequenceNumber = currentCount + 1;

    // Insert user message
    db.insert(message)
      .values({
        id: messageId,
        taskId: id,
        role: "user",
        parts: serializeJson([{ type: "text", text: content }]),
        metadata: null,
        compression: null,
        sequenceNumber,
        createdAt: now,
      })
      .run();

    // Update task
    db.update(task)
      .set({
        messageCount: sequenceNumber,
        lastMessageAt: now,
        updatedAt: now,
      })
      .where(eq(task.id, id))
      .run();

    return { status: "submitted" as const, sequenceNumber };
  });

  ipcMain.handle("task:abort", async (_event, _id: string) => {
    // Delegates to agent:abort — handled by agent-handler
  });
}
