/**
 * Compaction 模块公开 API
 *
 * 心智模型 — 4 个 tier（信息损失递增）：
 *   Ct (tier-tool)    每工具压缩，结构化截断
 *   Cs (tier-segment) 段落 LLM 摘要（stage-aware + linear cutoff）
 *   Cr (tier-round)   整轮折叠（precompute RoundSummary 反应式消费）
 *   D  (drop 兜底)    本模块无单独 drop tier 文件——drop 行为按所属 tier 归位：
 *                       · Cs B 路径失败 → tiers/segment.ts 的 makeDropStageSummary /
 *                                         makeDropLinearPlaceholder
 *                       · Cr 缓存丢失   → tiers/round.ts 的 makeRoundDropPlaceholder
 *                       · 顶层 tool drop → tiers/tool.ts 的 dropTools /
 *                                         makeDropToolCacheEntry
 *                     drop 后仍超 budget 时抛 agent 层 ContextLengthError
 *                     （定义在 ../errors.ts，状态机 §8.4.5 D2）。
 *
 * 入口：
 *   - prepareInitialMessages      round 起手三层压缩 + 前置还原
 *   - createStepCompactor         per-step 编排器（compact + replayAll）
 *   - generateRoundSummary        round 末预生成 RoundSummary（onFinish）
 *   - createOnToolCallFinish      onToolCallFinish handler 工厂（eager Ct）
 */

// 高层编排 API
export { prepareInitialMessages } from "./orchestrator";
export { createStepCompactor } from "./step-compactor";

// 轮次摘要（onFinish 调用）
export { generateRoundSummary } from "./round-precompact";

// Tool 层（Ct）预压缩钩子（onToolCallFinish 用，仅主对话轮次）
export { createOnToolCallFinish } from "./tool-precompact";

// 工厂
export { createCompactionDeps } from "./types";

// 类型
export type { CompactionDeps, CompactionStorage, MessageCompaction } from "./types";

// Token 计数
export { estimateTokens } from "./utils/messages";
