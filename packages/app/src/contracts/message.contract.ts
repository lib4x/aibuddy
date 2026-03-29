import type { MessageCompaction, MessageData, MessageQueryOptions } from "@zapvol/common";

export interface MessageService {
  /** 创建消息 */
  create(
    userId: string,
    taskId: string,
    message: { id: string; role: "user" | "assistant"; parts: unknown[]; metadata?: unknown },
  ): Promise<MessageData>;

  /** 创建或更新消息（幂等） */
  createOrUpdate(
    userId: string,
    taskId: string,
    message: { id: string; role: "user" | "assistant"; parts: unknown[]; metadata?: unknown },
  ): Promise<MessageData>;

  /** 查询任务消息列表 */
  list(taskId: string, userId: string, options?: MessageQueryOptions): Promise<MessageData[]>;

  /** 获取单条消息 */
  getById(messageId: string, userId: string): Promise<MessageData | null>;

  /** 更新消息内容 */
  update(messageId: string, userId: string, updates: { parts?: unknown[]; metadata?: unknown }): Promise<MessageData>;

  /** 删除消息 */
  delete(messageId: string, userId: string): Promise<void>;

  /** 更新消息压缩数据 */
  updateCompaction(messageId: string, compaction: MessageCompaction): Promise<void>;
}
