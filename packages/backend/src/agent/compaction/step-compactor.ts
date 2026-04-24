/**
 * 步骤内压缩编排（Step Compactor）
 *
 * 作为 agent loop 每步 prepareStep 的回调，编排三级压缩：
 *
 * 机制零 — 轮次降级（applyFallbacks + consume more）
 *   从最旧的 raw round 开始，用预构建的 RoundSummary 逐个替换
 *   零 LLM 调用，降到预算以下即停；Rn-1 无特殊保护，只是顺序上最后被动
 *
 * 机制一 — 工具截断（truncateTools）
 *   按体积保护最新尾段（`budget × TOOL_KEEP_BUDGET_RATIO` 以内免压），
 *   单工具破硬顶（`budget × TOOL_HARD_CEILING_RATIO`）时无论新旧强制压缩
 *   通过 ServerToolConfig.compact 钩子或默认兜底压缩
 *
 * 机制二 — LLM 对话摘要（summarize）
 *   仅在前两级不够时触发，调用压缩 LLM 生成续写摘要
 *
 * ============================================================================
 * 跨步幂等重放（AI SDK 6 修复）
 * ============================================================================
 *
 * AI SDK 6 不把 prepareStep 返回的 messages 写回 responseMessages 累加器
 * （`dist/index.mjs:4219`/`:7109`——每步都是 [...initialMessages, ...responseMessages]
 * 重拼的 raw 态）。若把"已压缩"只存在 prepareStep 的返回值里，下一步 LLM 看到的
 * 又是 raw。
 *
 * 本文件 `compact()` 的设计是：每步前置**幂等重放**所有历史压缩决策
 *   - `appliedFallbackCount` 单调递增，每步从 raw stepMessages 重放前 N 个 fallback
 *   - `truncationState.tools` / `stageState.applied` 从 `.compact.json` / `.stage.json`
 *     缓存按 id 重放回压缩态
 * 然后再决定是否需要新的压缩（提升 appliedFallbackCount / 新 tool / 新 LLM 摘要）。
 */

import { type ModelMessage, type UIMessage } from "ai";

import { applyStageRestorationAllRounds, applyToolRestoration } from "./compaction-restorer";
import { BUDGET_RATIO } from "./config";
import { toUIMessages } from "./model-to-ui";
import { summarize } from "./step-summarizer";
import { truncateTools } from "./tool-truncation";
import type { CompactResult, RoundFallback, StepCompactorOptions } from "./types";
import { estimateTokens, toModelMessages } from "./utils";

// ============================================================================
// 公开 API
// ============================================================================

/**
 * 步骤内压缩入口。
 *
 * 流程：
 *   1. Replay — applyFallbacks 按 appliedFallbackCount 重放；tool / stage 按 state 从缓存重放
 *   2. Budget check — lastUsage.totalTokens（上一步 LLM 实测）vs budget，未超直接返回
 *   3. Consume — 递增 appliedFallbackCount 消费更多 fallback，每次 re-replay 保持幂等
 *   4. Mechanism 1 — 新 tool 截断（`truncateTools` 跳过已在 state.tools 的条目）
 *   5. Mechanism 2 — LLM 摘要（有冷却，仅在前两级不够时触发）
 */
export async function compact(
  allMessages: ModelMessage[],
  options: StepCompactorOptions,
): Promise<CompactResult> {
  const { deps, roundFallbacks } = options;
  const log = deps.logger.child({ module: "step-compactor" });
  const budget = Math.floor(deps.contextWindow * BUDGET_RATIO);

  // ── Phase 1: 重放所有历史决策 ─────────────────────────────────
  let messages = await replayAll(allMessages, options);
  let effectiveSummarizedRoundCount = options.summarizedRoundCount + options.appliedFallbackCount;

  // ── Phase 2: 预算判断（基于上一步 LLM 实测值）───────────────
  // 值的语义："下一次 LLM 调用 prompt 大小"的近似值。下一步 prompt = 本步 input +
  // 本步 output + tool results；totalTokens = input + output 覆盖前两项，少 tool
  // results 那一段是已知的 lag（不可避免，除非每步 estimateTokens 全量重算）。
  //
  // 读取优先级（从高到低）：
  //   1. deps.getContextTokens() —— 业务层 ZapvolContext.contextTokens 实时快照
  //      （agent-round 在 onStepFinish 写入；轮次起点也 seed 为 checkpoint 继承值）
  //   2. estimateTokens(messages) —— 兜底粗估（无 ctx 注入的纯单测才会命中）
  let currentTokens = options.deps.getContextTokens?.() ?? estimateTokens(messages);

  if (currentTokens < budget) {
    return { messages, compactedPrefixEnd: effectiveSummarizedRoundCount - 1 };
  }

  log.info("compaction.step_triggered", {
    taskId: deps.taskId,
    currentTokens,
    budget,
    overBudget: currentTokens - budget,
    appliedFallbackCount: options.appliedFallbackCount,
    totalFallbacks: roundFallbacks.length,
  });

  // ── Phase 3: 机制零 —— 增量消费更多 fallback ──────────────────
  if (options.appliedFallbackCount < roundFallbacks.length && currentTokens > budget) {
    const tokensBefore = currentTokens;
    const consumed = await consumeMoreFallbacks(allMessages, options, currentTokens, budget);
    messages = consumed.messages;
    currentTokens = consumed.tokensAfter;
    effectiveSummarizedRoundCount = options.summarizedRoundCount + options.appliedFallbackCount;
    log.info("compaction.round_degraded", {
      taskId: deps.taskId,
      tokensBefore,
      tokensAfter: currentTokens,
      reduction: tokensBefore - currentTokens,
      consumedCount: consumed.consumedCount,
      appliedFallbackCount: options.appliedFallbackCount,
    });
    if (currentTokens <= budget) return { messages, compactedPrefixEnd: effectiveSummarizedRoundCount - 1 };
  }

  // ── Phase 4: 机制一 —— 新 tool 截断 ────────────────────────────
  const pending = messages.slice(effectiveSummarizedRoundCount);
  if (pending.length === 0) return { messages, compactedPrefixEnd: effectiveSummarizedRoundCount - 1 };

  const uiPending = toUIMessages(pending);
  const tokensBeforeTool = currentTokens;
  const toolResult = await truncateTools(uiPending, deps, options.truncationState, currentTokens, budget);
  currentTokens = toolResult.tokensAfter;

  if (tokensBeforeTool !== currentTokens) {
    log.info("compaction.tools_truncated", {
      taskId: deps.taskId,
      tokensBefore: tokensBeforeTool,
      tokensAfter: currentTokens,
      reduction: tokensBeforeTool - currentTokens,
      totalTruncated: options.truncationState.tools.size,
    });
  }

  if (currentTokens <= budget) {
    const truncatedModel = await toModelMessages(toolResult.result);
    return {
      messages: [...messages.slice(0, effectiveSummarizedRoundCount), ...truncatedModel],
      compactedPrefixEnd: effectiveSummarizedRoundCount - 1,
    };
  }

  // ── Phase 5: 机制二 —— LLM 摘要（含 stage-aware 新压缩）────────
  log.info("compaction.llm_summarize_triggered", {
    taskId: deps.taskId,
    currentTokens,
    budget,
    overBudget: currentTokens - budget,
  });
  const compactedUI = await summarize(toolResult.result, uiPending, pending, options, currentTokens, budget);
  const compactedModel = await toModelMessages(compactedUI);

  return {
    messages: [...messages.slice(0, effectiveSummarizedRoundCount), ...compactedModel],
    compactedPrefixEnd: effectiveSummarizedRoundCount - 1,
  };
}

// ============================================================================
// Phase 1: 重放（fallback + tool + stage）
// ============================================================================

/**
 * 幂等重放所有已记录的压缩决策。同一 raw stepMessages + 同一 state → 输出字节一致。
 *
 * 顺序必须与原压缩顺序一致：fallback（round 层） → tool（pending 内截断） → stage（pending 内插入摘要）
 */
async function replayAll(allMessages: ModelMessage[], options: StepCompactorOptions): Promise<ModelMessage[]> {
  // (a) Round 层：按 count 从 ORIGINAL 位置重放 fallback
  let messages = applyFallbacks(allMessages, options.roundFallbacks, options.appliedFallbackCount);

  const effectiveSummarizedRoundCount = options.summarizedRoundCount + options.appliedFallbackCount;
  if (messages.length <= effectiveSummarizedRoundCount) return messages;

  // (b) Tool + stage 层：仅在 pending 区域上重放（前缀都是摘要消息，与 tool/stage 无关）
  const hasTools = options.truncationState.tools.size > 0;
  const hasStages = options.stageState.applied.size > 0;
  if (!hasTools && !hasStages) return messages;

  let uiPending = toUIMessages(messages.slice(effectiveSummarizedRoundCount));

  if (hasTools) {
    uiPending = await applyToolRestoration(uiPending, options.truncationState.tools, options.deps);
  }
  if (hasStages) {
    uiPending = await applyStageRestorationAllRounds(uiPending, options.stageState.applied, options.deps);
  }

  const pendingModel = await toModelMessages(uiPending);
  return [...messages.slice(0, effectiveSummarizedRoundCount), ...pendingModel];
}

// ============================================================================
// Phase 3: 机制零 —— 增量消费
// ============================================================================

/**
 * 从当前 appliedFallbackCount 起逐个消费更多 fallback，直到达预算或用尽。
 *
 * 不再保护 Rn-1 —— 老版本把最新一轮留到最后才动，意图是"保住当前活跃对话"，
 * 但在"单轮内部爆炸"（如用户一次输入 1M tokens、工具产生 1M tokens 输出）场景下
 * 这个计数保护反而变成 bug：最新一轮本身就是超大项，越保护越穿底。
 * 现在从旧到新线性消费，Rn-1 只是顺序上最后被动，不再是 sacred cow。
 *
 * 每增量一次都 re-run replay，保证 messages 始终等价于"从 raw 一次性 replay 当前 count"。
 */
async function consumeMoreFallbacks(
  allMessages: ModelMessage[],
  options: StepCompactorOptions,
  currentTokens: number,
  budget: number,
): Promise<{ messages: ModelMessage[]; tokensAfter: number; consumedCount: number }> {
  const { roundFallbacks } = options;
  let tokens = currentTokens;
  let consumedCount = 0;

  // 从旧到新线性消费，直到达预算或用尽。Rn-1 作为最后一个 fallback 正常参与循环。
  while (options.appliedFallbackCount < roundFallbacks.length && tokens > budget) {
    tokens -= roundFallbacks[options.appliedFallbackCount].tokenReduction;
    options.appliedFallbackCount += 1;
    consumedCount += 1;
  }

  // Re-run replay 得到与新 count 对应的 messages。即使本次零消费（理论上不可达，
  // 外层守卫已保证进入时必有消费空间），调用 replayAll 也是幂等的。
  const messages = await replayAll(allMessages, options);

  return { messages, tokensAfter: tokens, consumedCount };
}

// ============================================================================
// 轮次降级：幂等 applyFallbacks（从 ORIGINAL 位置重放，delta 自推算）
// ============================================================================

/**
 * 对 raw messages 依次应用前 `count` 个 fallback。
 *
 * roundFallbacks 存的是 ORIGINAL 位置（restoreMessages 时的 start/length），
 * 每次应用会让后续 fallback 的原始位置与当前数组位置错开 `length - 1`（N 条替换为 1 条）。
 * 累计 delta，用 `adjustedStart = fb.start - cumulativeDelta` 定位。
 *
 * 幂等：同一 (messages, count) 多次调用返回相等结构。
 * 不 mutate 入参 messages / roundFallbacks。
 */
export function applyFallbacks(
  messages: ModelMessage[],
  fallbacks: readonly RoundFallback[],
  count: number,
): ModelMessage[] {
  if (count <= 0 || fallbacks.length === 0) return messages;
  const effectiveCount = Math.min(count, fallbacks.length);

  let result = messages;
  let cumulativeDelta = 0;
  for (let i = 0; i < effectiveCount; i++) {
    const fb = fallbacks[i];
    const adjustedStart = fb.start - cumulativeDelta;
    result = [...result.slice(0, adjustedStart), fb.summaryMessage, ...result.slice(adjustedStart + fb.length)];
    cumulativeDelta += fb.length - 1;
  }
  return result;
}

// ============================================================================
// 仅为内部测试暴露 —— 不属于公开 API
// ============================================================================

export type { UIMessage };
