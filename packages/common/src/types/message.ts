/**
 * 消息相关类型定义
 */

/**
 * 消息返回数据(API 返回)
 *
 * role:
 * user / assistant —— 对话流主体
 * meta —— zapvol 内部记账(历史压缩标记 compact_boundary subtype 残留);
 * 不再产生新的 meta 消息,但老数据库可能还有,过滤路径保留。
 * 不进 LLM 入参,UI 路径默认在 repository 层过滤;backend agent loop
 * 走 loadAllMessages 拿全量。
 */
export interface MessageData {
  id: string;
  taskId: string;
  role: "user" | "assistant" | "meta";
  parts: any[];
  metadata?: any;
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
