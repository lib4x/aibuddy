/**
 * Task 类型定义
 */

import type { LanguageModelUsage } from "ai";
import { z } from "zod";

// ============================================================================
// Task Metadata（DB task.metadata jsonb 列）
// ============================================================================

export const taskMetadataSchema = z.object({
  /** 上一轮结束时的上下文 usage — prepareInitialMessages 用 totalTokens 判断是否需要压缩 */
  contextUsage: z.custom<LanguageModelUsage>().optional(),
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
}
