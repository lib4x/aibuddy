/**
 * Task 类型定义
 */

import type { LanguageModelUsage } from "ai";
import { z } from "zod";

// ============================================================================
// Task Metadata（DB task.metadata jsonb 列）
// ============================================================================

/**
 * 全局摘要 — 覆盖最旧的 N 轮对话，由 prepareInitialMessages 触发生成。
 *
 * 增量更新：新轮次溢出时，将其合并到已有摘要中（而非从头生成）。
 */
export const globalSummarySchema = z.object({
  /** 摘要文本 */
  content: z.string(),
  /** 该摘要覆盖到哪条 assistant 消息（包含该消息及之前的所有轮次） */
  checkpointMessageId: z.string(),
  /** 被摘要覆盖的轮次数 */
  roundCount: z.number(),
  /** 摘要的 token 数（精确值，来自压缩 LLM 的 outputTokens） */
  tokens: z.number().optional(),
  /** 最后更新时间 */
  updatedAt: z.number(),
});

export type GlobalSummary = z.infer<typeof globalSummarySchema>;

export const taskMetadataSchema = z.object({
  /** 上一轮结束时的上下文 usage — prepareInitialMessages 用 totalTokens 判断是否需要压缩 */
  contextUsage: z.custom<LanguageModelUsage>().optional(),
  /** 全局摘要 — 覆盖最旧的 N 轮，避免每次重新生成 */
  globalSummary: globalSummarySchema.optional(),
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
  title: string;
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
    title: string;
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
  title: string;
  messageCount: number;
  isActive: boolean;
  isPinned: boolean;
  createdAt: number;
  updatedAt: number;
  lastMessageAt?: number;
}
