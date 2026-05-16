import type { LanguageModelUsage, UITool, UIToolInvocation } from "ai";

import type {
  AssistantMetadata,
  CreateTaskData,
  CreateTaskInput,
  MessageData,
  Task,
  TaskDetail,
  UpdateTaskInput,
  ZapvolMessagePart,
} from "@zapvol/common";

import type { StepUsageData, SubagentExecution } from "../agent/types";

export interface TaskExecutionData {
  taskId: string;
  userId: string;
  messageCount: number;
  metadata: Record<string, unknown> | null;
}

export interface TaskCreateExtras {
  /** Tag this task as triggered by the given schedule. Forwarded into the task row. */
  scheduleId?: string;
}

/** Reconciler 用的轻量视图 —— 只包含判断"是否僵尸"所需字段,避免拉全表。 */
export interface ActiveTaskSnapshot {
  id: string;
  userId: string;
  /** epoch ms,用于 Redis 不可用时的时间戳兜底判定。 */
  updatedAt: number;
}

export interface TaskRepository {
  // -- CRUD --
  list(userId: string, projectId?: string): Promise<Task[]>;
  get(userId: string, taskId: string): Promise<TaskDetail | null>;
  /** 查询全平台 isActive=true 的任务(给 reconciler 扫僵尸用)。不分用户。 */
  listActive(): Promise<ActiveTaskSnapshot[]>;
  create(userId: string, data: CreateTaskInput, extras?: TaskCreateExtras): Promise<CreateTaskData>;
  update(
    taskId: string,
    data: Partial<UpdateTaskInput> & {
      isActive?: boolean;
      /** Set to a Date / epoch ms to mark task as waiting for user input. Set to null to clear. */
      awaitingUserInputAt?: Date | number | null;
    },
  ): Promise<TaskDetail>;
  remove(taskId: string): Promise<void>;
  getMessages(taskId: string, options?: { limit?: number; afterSequence?: number }): Promise<MessageData[]>;
  insertUserMessage(taskId: string, content: string, currentMessageCount: number): Promise<{ sequenceNumber: number }>;
  persistAssistantMessage(taskId: string, messageId: string, text: string, currentMessageCount: number): Promise<void>;
  updateTitle(taskId: string, title: string): Promise<void>;

  // -- Execution --
  getTaskForExecution(userId: string, taskId: string): Promise<TaskExecutionData | null>;
  getTaskById(taskId: string): Promise<TaskExecutionData | null>;
  loadAllMessages(taskId: string): Promise<MessageData[]>;
  saveUserMessage(
    taskId: string,
    msg: { id: string; role: string; parts: ZapvolMessagePart[]; metadata?: Record<string, unknown> },
    currentMessageCount: number,
  ): Promise<void>;
  updateToolInvocations(taskId: string, messageId: string, toolInvocations: UIToolInvocation<UITool>[]): Promise<void>;
  upsertAssistantMessage(
    taskId: string,
    messageId: string,
    parts: unknown[],
    metadata: Omit<AssistantMetadata, "totalUsage">,
    totalUsage: LanguageModelUsage | null,
    currentMessageCount: number,
  ): Promise<{ isNew: boolean; messageCount: number }>;
  updateTaskMetadata(taskId: string, metadata: Record<string, unknown>, messageCount: number): Promise<void>;
  updateMessageCompaction(messageId: string, compaction: unknown): Promise<void>;
  saveTokenUsage(taskId: string, messageId: string, stepUsages: StepUsageData[]): Promise<void>;
  saveSubagentExecutions(
    taskId: string,
    userId: string,
    messageId: string,
    executions: SubagentExecution[],
  ): Promise<void>;
}
