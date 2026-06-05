/**
 * Task 类型定义
 */

import { z } from "zod";

// ============================================================================
// Task Metadata（DB task.metadata jsonb 列）
// ============================================================================

export const taskMetadataSchema = z.object({
  /**
   * 上一步 LLM 调用的 `step.usage.totalTokens` 快照(= inputTokens + outputTokens)。
   * 用途:next turn 启动时由 prepareInitialMessages 读取作为预算判断的输入。
   */
  prevStepTotalTokens: z.number().optional(),
  /**
   * In-flight turn(已开始未完成的 turn)内存状态 —— 跨 `agent.stream()` 调用续命用。
   *
   * 触发场景:HITL pause / abort+resume / crash 重启 / 进程迁移。turn 自然完成 → 清空。
   *
   * `toolCompactions`: stepRunner 内存 appliedByCallId 序列化(toolCallId → 压缩后的 ToolUIPart)。
   */
  inFlightTurn: z
    .object({
      toolCompactions: z.record(z.string(), z.unknown()),
    })
    .optional(),
});

export type TaskMetadata = z.infer<typeof taskMetadataSchema>;

// ============================================================================
// Token 使用量
// ============================================================================

/**
 * 聚合后的 Token 使用量统计
 */
export interface AggregatedUsage {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  cachedInputTokens: number;
  reasoningTokens: number;
}

/**
 * 任务状态
 */
export type TaskStatus = "submitted" | "streaming" | "ready" | "error";

/**
 * 任务项信息
 */
export interface Task {
  id: string;
  title: string | null;
  createdAt: number;
  updatedAt: number;
  isRunning: boolean;
  isPinned: boolean;
  messageCount: number;
  usage?: AggregatedUsage;
  /** When non-null, this task was created by a fire of this Schedule. Drives UI badge. */
  scheduleId?: string | null;
  /** Epoch ms set when the task is parked in a HITL prompt waiting for user input.
   *  Drives the sidebar "needs input" badge. Null when not waiting. */
  awaitingUserInputAt?: number | null;
}

/**
 * 分组的任务列表
 */
export interface GroupedTasks {
  today: Task[];
  yesterday: Task[];
  thisWeek: Task[];
  older: Task[];
}

/**
 * 任务流状态
 */
export type TaskStreamStatus = "active" | "done" | "not_found";

/**
 * 创建任务返回数据
 */
export interface CreateTaskData {
  task: {
    id: string;
    title: string | null;
    createdAt: number;
    updatedAt: number;
    messageCount: number;
  };
  message: {
    id: string;
    role: "user" | "assistant";
    sequenceNumber: number;
    createdAt: number;
  };
}

/**
 * 任务详情（API 返回）
 */
export interface TaskDetail {
  id: string;
  userId: string;
  projectId?: string | null;
  title: string | null;
  messageCount: number;
  isActive: boolean;
  isPinned: boolean;
  createdAt: number;
  updatedAt: number;
  lastMessageAt?: number;
  scheduleId?: string | null;
  /** Epoch ms when the task entered HITL waiting state. Null when not waiting. */
  awaitingUserInputAt?: number | null;
}
