/**
 * Task 类型定义
 */

import { z } from "zod";

// ============================================================================
// Task Metadata（DB task.metadata jsonb 列）
// ============================================================================

export const taskMetadataSchema = z.object({
  /**
   * 上一步 LLM 调用的 `step.usage.totalTokens` 快照（= inputTokens + outputTokens）。
   *
   * 用途：next round 启动时由 prepareInitialMessages 读取作为预算判断的输入；
   *       与下面三个 index 字段成对，共同描述上一轮末的压缩状态。
   *
   * 不是严格的 "context size" / "prompt size"——值含 output tokens 但不含本步新产生的
   * tool results。详见 `ZapvolContext.lastStepTotalTokens` 的 docstring。
   */
  lastStepTotalTokens: z.number().optional(),
  /**
   * 上一轮末处于压缩态的 compactable 轮次分区。
   *
   * summarized — 被替换为 RoundSummary 的轮次数（从最旧起连续计数）
   * dropped    — 被完全丢弃的轮次数（dropped 是 summarized 的前缀子集）
   *
   * 与 lastStepTotalTokens 成对持久化：三个 index 字段（round / tool / stage）共同
   * 描述 lastStepTotalTokens 对应的压缩快照，次轮前置还原时精确匹配该快照。
   */
  compactedRounds: z
    .object({
      summarized: z.number(),
      dropped: z.number(),
    })
    .optional(),
  /**
   * 上一轮末实际应用过工具截断的 toolCallId 列表（Tier 1 的压缩决策 index）。
   *
   * 注意与 {toolCallId}.compact.json 缓存文件的区别：缓存是"潜在可压缩的内容"，
   * 这个列表是"本轮实际生效的工具截断"。前置还原时只对此列表中的 id 查缓存 + 套用。
   */
  compactedToolIds: z.array(z.string()).optional(),
  /**
   * 上一轮末实际应用过 stage 摘要的 anchorToolCallId 列表（Tier 2 stage-aware 的压缩决策 index）。
   *
   * 与 compactedToolIds 同理：区别于 {anchorToolCallId}.stage.json 缓存，
   * 这个列表是"本轮实际生效的 stage 摘要"。
   */
  compactedStageIds: z.array(z.string()).optional(),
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
