import type {
  CreateTaskData,
  MessageData,
  PlanningMode,
  Task,
  TaskApprovalMode,
  TaskDetail,
  TaskFinishReason,
} from "@zapvol/common";

import type { task, taskMessage } from "@/db/schemas";

type TaskRow = typeof task.$inferSelect;
type MessageRow = typeof taskMessage.$inferSelect;

// ---- DB → API ----

export function toTask(row: TaskRow): Task {
  return {
    id: row.id,
    title: row.title ?? null,
    messageCount: row.messageCount,
    // 真正"compute 在跑"才算 running —— HITL 等待时 isActive 仍为 true 但不应转圈,
    // 由 awaitingUserInputAt 自己的徽章承担可视化。
    isRunning: row.isActive && row.awaitingUserInputAt == null,
    isPinned: row.isPinned,
    createdAt: row.createdAt.getTime(),
    updatedAt: row.updatedAt.getTime(),
    scheduleId: row.scheduleId ?? null,
    awaitingUserInputAt: row.awaitingUserInputAt?.getTime() ?? null,
    modelSlug: row.modelSlug ?? null,
    approvalMode: (row.approvalMode as TaskApprovalMode | null) ?? null,
    planningMode: (row.planningMode as PlanningMode | null) ?? null,
    knowledgeIds: (row.knowledgeIds as string[] | null) ?? null,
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
    awaitingUserInputAt: row.awaitingUserInputAt?.getTime() ?? null,
    modelSlug: row.modelSlug ?? null,
    modelProvider: row.modelProvider ?? null,
    approvalMode: (row.approvalMode as TaskApprovalMode | null) ?? null,
    planningMode: (row.planningMode as PlanningMode | null) ?? null,
    knowledgeIds: (row.knowledgeIds as string[] | null) ?? null,
    lastFinishReason: (row.lastFinishReason as TaskFinishReason | null) ?? null,
  };
}

export function toMessage(row: MessageRow): MessageData {
  return {
    id: row.id,
    taskId: row.taskId,
    role: row.role as MessageData["role"],
    parts: row.parts as MessageData["parts"],
    metadata: (row.metadata as MessageData["metadata"]) ?? undefined,
    totalUsage: (row.totalUsage as MessageData["totalUsage"]) ?? null,
    feedback: (row.feedback as MessageData["feedback"]) ?? null,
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

// 注:`toCreateTaskData.message.role` 仍是 `"user" | "assistant"` —— 该函数仅用于"创建 task 时
// 返回首条消息",首条消息必然是 user(create flow);不会是 meta role 压缩标记。
