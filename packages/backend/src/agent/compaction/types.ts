/**
 * Compaction 模块类型定义
 */

import type { LanguageModel, ModelMessage } from "ai";

import type { ZapvolMessage } from "@zapvol/common";

import type { Logger } from "../../logger";

// 从 @zapvol/common 重导出
export type { RoundSummary, MessageCompaction, TaskMetadata } from "@zapvol/common";

// ============================================================================
// 依赖注入
// ============================================================================

/** 文件存储接口（沙箱 / 本地文件系统 / mock） */
export interface CompactionStorage {
  read(path: string): Promise<string | null>;
  write(path: string, content: string): Promise<void>;
}

/** Compaction 模块的外部依赖，由应用层注入 */
export interface CompactionDeps {
  /** 任务 ID（落盘路径前缀） */
  taskId: string;
  /** 文件存储 */
  storage: CompactionStorage;
  /** 创建语言模型实例 */
  createModel: (modelId: string) => LanguageModel;
  /** 主模型的上下文窗口大小（token 数） */
  contextWindow: number;
  /** 压缩 LLM 的模型 ID */
  compactionModelId: string;
  /** 压缩 LLM 的 fallback 模型 ID */
  compactionFallbackModelId?: string;
  /** Logger instance (injected by host, use noopLogger as default) */
  logger: Logger;
}

// ============================================================================
// 对话轮次
// ============================================================================

/** 一轮对话：user + assistant */
export interface ConversationRound {
  user: ZapvolMessage;
  assistant: ZapvolMessage;
}

/** 带原始数组索引的轮次 */
export interface IndexedRound extends ConversationRound {
  userIdx: number;
  assistantIdx: number;
}

// ============================================================================
// 轮次降级（机制零）
// ============================================================================

/**
 * raw round 的降级方案（预构建，step compactor 按序消费）。
 * 数组从旧到新排列，Rn-1 排最后。
 */
export interface RoundFallback {
  /** round 在 ModelMessage[] 中的起始索引 */
  start: number;
  /** 占多少条 ModelMessage */
  length: number;
  /** 替换为这条 summary */
  summaryMessage: ModelMessage;
  /** 替换后节省的 tokens */
  tokenReduction: number;
}

// ============================================================================
// 工具截断状态（机制一，跨步骤持久化）
// ============================================================================

/** 已截断的工具记录（跨步骤持久化） */
export interface TruncationState {
  /** 已截断的 toolCallId 集合（避免重复扫描） */
  tools: Set<string>;
  /** 累计节省的 tokens（观测用，不参与压缩决策） */
  totalReduction: number;
}

// ============================================================================
// Step Compactor 配置
// ============================================================================

/** compact() 的内部参数（由 createStepCompactor 构建，跨步骤共享） */
export interface StepCompactorOptions {
  /** 前缀中的摘要消息数（不参与步骤内压缩） */
  initialCount: number;
  /** LLM 摘要冷却状态 */
  summarizationCooldown: { lastSummaryTokens: number };
  /** 外部依赖 */
  deps: CompactionDeps;
  /** 轮次降级方案（从旧到新） */
  roundFallbacks: RoundFallback[];
  /** 工具截断状态 */
  truncationState: TruncationState;
  /** 上一轮末尾的上下文 token 总量（精确值），steps 为 0 时作为初始 token 数 */
  lastContextTokens?: number;
}
