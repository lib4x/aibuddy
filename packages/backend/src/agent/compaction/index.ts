/**
 * Compaction 模块公开 API
 *
 * 心智模型 — 4 个 tier（信息损失递增）：
 *   Ct (tier-tool)    每工具压缩，结构化截断
 *   Cs (tier-segment) 段落 LLM 摘要（stage-aware + linear cutoff）
 *   Cr (tier-round)   整轮折叠（precompute RoundSummary 反应式消费）
 *   D  (tier-drop)    硬失败 ContextLengthError（D1 placeholder 散在各 tier）
 *
 * 入口：
 *   - prepareInitialMessages       round 起手三层压缩 + 前置还原
 *   - createStepCompactor   per-step 编排器（compact + replayAll）
 *   - generateRoundSummary  round 末预生成 RoundSummary（onFinish）
 *   - createToolPrecompactHook  toolCallFinish 钩子（eager Ct，生产者侧 → 消费者 tiers/tool.ts）
 */

// 高层编排 API
export { prepareInitialMessages } from "./orchestrator";
export { createStepCompactor } from "./step-compactor";

// 轮次摘要（onFinish 调用）
export { generateRoundSummary, formatRoundSummary } from "./round-precompact";

// Tool 层（Ct）预压缩钩子（onToolCallFinish 用，仅主对话轮次）
export { createToolPrecompactHook } from "./tool-precompact";

// 工厂
export { createCompactionDeps } from "./types";

// Stage 分组（前端 UI 共用此结构）
export { extractStageGroups } from "./tiers/segment";

// 类型
export type {
  CachedStageSummary,
  CompactionDeps,
  CompactionStorage,
  ConversationRound,
  CrCandidate,
  IndexedRound,
  MessageCompaction,
  RoundSummary,
  StageDisplayTodo,
  StageGroup,
  StageGroupingResult,
  StageSummary,
  StepCompactorState,
  TaskMetadata,
} from "./types";

// 工具函数
export { countTokens, truncateHead, truncateString } from "./utils";

// D2 硬失败错误 + 主循环识别助手（D1 placeholder 是内部实现细节，不出口）
export {
  ContextLengthError,
  CONTEXT_LENGTH_CODE,
  isContextLengthError,
  describeContextLength,
  type ContextLengthDescription,
} from "./tiers/drop";

// ModelMessage → UIMessage 转换
export { toUIMessages as modelMessagesToUI } from "./model-to-ui";
