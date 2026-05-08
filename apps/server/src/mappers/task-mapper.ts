import type { CreateTaskData, MessageData, Task, TaskDetail } from "@zapvol/common";

import type { task, taskMessage } from "@/db/schemas";

type TaskRow = typeof task.$inferSelect;
type MessageRow = typeof taskMessage.$inferSelect;

// ---- DB → API ----

export function toTask(row: TaskRow): Task {
  return {
    id: row.id,
    title: row.title ?? null,
    messageCount: row.messageCount,
    isRunning: false,
    isPinned: row.isPinned,
    createdAt: row.createdAt.getTime(),
    updatedAt: row.updatedAt.getTime(),
    scheduleId: row.scheduleId ?? null,
  };
}

export function toTaskDetail(row: TaskRow): TaskDetail {
  return {
    id: row.id,
    userId: row.userId,
    projectId: row.projectId ?? null,
    title: row.title ?? null,
    messageCount: row.messageCount,
    isActive: row.isActive,
    isPinned: row.isPinned,
    createdAt: row.createdAt.getTime(),
    updatedAt: row.updatedAt.getTime(),
    lastMessageAt: row.lastMessageAt?.getTime(),
    scheduleId: row.scheduleId ?? null,
  };
}

export function toMessage(row: MessageRow): MessageData {
  return {
    id: row.id,
    taskId: row.taskId,
    role: row.role as "user" | "assistant",
    parts: row.parts as MessageData["parts"],
    metadata: (row.metadata as MessageData["metadata"]) ?? undefined,
    compaction: (row.compression as MessageData["compaction"]) ?? null,
    totalUsage: (row.totalUsage as MessageData["totalUsage"]) ?? null,
    sequenceNumber: row.sequenceNumber,
    createdAt: row.createdAt.getTime(),
  };
}

export function toCreateTaskData(taskRow: TaskRow, messageRow: MessageRow): CreateTaskData {
  return {
    task: {
      id: taskRow.id,
      title: taskRow.title ?? null,
      createdAt: taskRow.createdAt.getTime(),
      updatedAt: taskRow.updatedAt.getTime(),
      messageCount: taskRow.messageCount,
    },
    message: {
      id: messageRow.id,
      role: messageRow.role as "user" | "assistant",
      sequenceNumber: messageRow.sequenceNumber,
      createdAt: messageRow.createdAt.getTime(),
    },
  };
}
