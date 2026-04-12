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
 * 消息返回数据（API 返回）
 */
export interface MessageData {
  id: string;
  taskId: string;
  role: "user" | "assistant";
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
