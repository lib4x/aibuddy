/**
 * 消息相关类型定义
 */

/**
 * 轮次结构化摘要
 */
export interface RoundSummary {
  results: string[];
  fileChanges: Array<{ path: string; description: string }>;
  facts: string[];
  keyDecisions: string[];
}

/**
 * 消息 compaction 数据
 */
export interface MessageCompaction {
  roundSummary: RoundSummary;
  offloadPath?: string;
  originalTokens?: number;
  summaryTokens?: number;
}

/**
 * 消息返回数据(API 返回)
 *
 * role:
 *   user / assistant —— 对话流主体
 *   meta             —— zapvol 内部记账(目前只有压缩标记 compact_boundary subtype);不进 LLM 入参,
 *                       UI 路径默认在 repository 层过滤;backend agent loop 走 loadAllMessages 拿全量
 */
export interface MessageData {
  id: string;
  taskId: string;
  role: "user" | "assistant" | "meta";
  parts: any[];
  metadata?: any;
  compaction?: MessageCompaction | null;
  totalUsage?: unknown;
  sequenceNumber: number;
  createdAt: number;
}

/**
 * 消息查询选项
 */
export interface MessageQueryOptions {
  limit?: number;
  offset?: number;
  afterSequence?: number;
  beforeSequence?: number;
}
