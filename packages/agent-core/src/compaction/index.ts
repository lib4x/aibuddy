/**
 * Compaction 模块公开 API
 *
 * 初始消息压缩（prepareInitialMessages）：
 *   全局摘要 + 轮次摘要 + 原始轮次 + 新消息
 *
 * 步骤内压缩（step-compactor）：
 *   agent loop 每步执行工具截断 + LLM 摘要
 */

// 高层编排 API
export { createStepCompactor, prepareInitialMessages } from "./orchestrator";

// 轮次摘要（onFinish 调用）
export { generateRoundSummary, generateGlobalSummary, formatRoundSummary } from "./round-summarizer";

// 类型
export type {
  CompactionDeps,
  CompactionStorage,
  ConversationRound,
  GlobalSummary,
  IndexedRound,
  MessageCompaction,
  RoundFallback,
  RoundSummary,
  StepCompactorOptions,
  TaskMetadata,
} from "./types";

// 工具函数
export { estimateTokens, truncateHead, truncateString } from "./utils";

// ModelMessage → UIMessage 转换
export { toUIMessages as modelMessagesToUI } from "./model-to-ui";
