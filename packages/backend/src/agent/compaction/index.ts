/**
 * Compaction 模块公开 API
 *
 * 初始消息压缩（restoreMessages）：
 *   轮次摘要 + 原始轮次 + 新消息（超预算时丢弃最旧摘要）
 *
 * 步骤内压缩（step-compactor）：
 *   agent loop 每步执行工具截断 + LLM 摘要
 */

// 高层编排 API
export { createStepCompactor, restoreMessages } from "./orchestrator";

// 轮次摘要（onFinish 调用）
export { generateRoundSummary, formatRoundSummary } from "./round-summarizer";

// 预压缩钩子（onToolCallFinish 用，仅主对话轮次）
export { createPrecompactHook } from "./precompact";

// 工厂
export { createCompactionDeps } from "./types";

// Stage 分组
export { extractStageGroups } from "./stage-grouping";

// 类型
export type {
  CachedStageSummary,
  CompactionDeps,
  CompactionStorage,
  ConversationRound,
  IndexedRound,
  MessageCompaction,
  RoundFallback,
  RoundSummary,
  StageDisplayTodo,
  StageGroup,
  StageGroupingResult,
  StageSummary,
  StepCompactorOptions,
  TaskMetadata,
} from "./types";

// 工具函数
export { estimateTokens, truncateHead, truncateString } from "./utils";

// ModelMessage → UIMessage 转换
export { toUIMessages as modelMessagesToUI } from "./model-to-ui";
