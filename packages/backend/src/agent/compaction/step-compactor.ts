/**
 * 步骤内压缩编排（Step Compactor）
 *
 * 作为 agent loop 每步 prepareStep 的回调，编排三级压缩：
 *
 * 机制零 — 轮次降级（compactRounds）
 *   从最旧的 raw round 开始，用预构建的 RoundSummary 逐个替换
 *   零 LLM 调用，降到预算以下即停，Rn-1 最后才动
 *
 * 机制一 — 工具截断（truncateTools）
 *   保留最近 N 个 tool parts 完整，更早的逐个截断
 *   通过 ServerToolConfig.compact 钩子或 fallback 压缩
 *
 * 机制二 — LLM 对话摘要（summarize）
 *   仅在前两级不够时触发，调用压缩 LLM 生成续写摘要
 */

import { type ModelMessage, type StepResult, type ToolSet } from "ai";

import { BUDGET_RATIO } from "./config";
import { toUIMessages } from "./model-to-ui";
import { summarize } from "./step-summarizer";
import { truncateTools } from "./tool-truncation";
import type { RoundFallback, StepCompactorOptions } from "./types";
import { estimateTokens, toModelMessages } from "./utils";

// ============================================================================
// 公开 API
// ============================================================================

/**
 * 步骤内压缩入口。
 *
 * 三级递进：轮次降级 → 工具截断 → LLM 摘要。
 * 每级处理后检查 tokensAfter ≤ budget，够了就停。
 */
export async function compact(
  allMessages: ModelMessage[],
  steps: StepResult<ToolSet>[],
  options: StepCompactorOptions,
): Promise<ModelMessage[]> {
  const { deps, roundFallbacks } = options;
  const log = deps.logger.child({ module: "step-compactor" });
  const budget = Math.floor(deps.contextWindow * BUDGET_RATIO);

  // 快速前置检查：上下文未超预算 → 不需要任何压缩
  const lastUsage = steps.length > 0 ? steps[steps.length - 1].usage : null;
  let currentTokens = lastUsage
    ? (lastUsage.totalTokens ?? 0)
    : (options.lastContextTokens ?? estimateTokens(allMessages));

  if (currentTokens < budget) {
    return allMessages;
  }

  log.info("compaction.step_triggered", {
    taskId: deps.taskId,
    step: steps.length,
    currentTokens,
    budget,
    overBudget: currentTokens - budget,
  });

  let messages = allMessages;

  // ── 机制零：轮次降级（raw round → RoundSummary）────────────────
  if (roundFallbacks.length > 0 && currentTokens > budget) {
    const tokensBefore = currentTokens;
    const compacted = compactRounds(messages, roundFallbacks, currentTokens, budget);
    messages = compacted.result;
    currentTokens = compacted.tokensAfter;
    // 每消费一个 fallback 就在 messages 数组中多出一条 summary 消息，
    // 该消息语义上属于"已压缩前缀"，initialCount 同步前移避免被机制一/二重复处理
    if (compacted.consumedCount > 0) {
      options.initialCount += compacted.consumedCount;
      options.runtimeCompactedCount += compacted.consumedCount;
    }
    log.info("compaction.round_degraded", {
      taskId: deps.taskId,
      tokensBefore,
      tokensAfter: currentTokens,
      reduction: tokensBefore - currentTokens,
      consumedCount: compacted.consumedCount,
      remainingFallbacks: roundFallbacks.length,
      newInitialCount: options.initialCount,
    });
    if (currentTokens <= budget) return messages;
  }

  // ── 机制一：工具截断 ───────────────────────────────────────────
  const { initialCount } = options;
  const pending = messages.slice(initialCount);
  if (pending.length === 0) return messages;

  const uiMessages = toUIMessages(pending);
  const tokensBefore = currentTokens;
  const toolResult = await truncateTools(uiMessages, deps, options.truncationState, currentTokens, budget);
  currentTokens = toolResult.tokensAfter;

  if (tokensBefore !== currentTokens) {
    log.info("compaction.tools_truncated", {
      taskId: deps.taskId,
      tokensBefore,
      tokensAfter: currentTokens,
      reduction: tokensBefore - currentTokens,
      totalTruncated: options.truncationState.tools.size,
    });
  }

  if (currentTokens <= budget) {
    const model = await toModelMessages(toolResult.result);
    return [...messages.slice(0, initialCount), ...model];
  }

  // ── 机制二：LLM 对话摘要（截断不够时触发）──────────────────────
  log.info("compaction.llm_summarize_triggered", {
    taskId: deps.taskId,
    currentTokens,
    budget,
    overBudget: currentTokens - budget,
  });
  const compacted = await summarize(toolResult.result, uiMessages, pending, options, currentTokens, budget);

  const compactedModel = await toModelMessages(compacted);

  return [...messages.slice(0, initialCount), ...compactedModel];
}

// ============================================================================
// 机制零：轮次降级
// ============================================================================

/**
 * 逐个降级最旧的 raw round，直到低于预算或只剩 Rn-1。
 *
 * Rn-1 排在 fallbacks 最后。当 fallbacks.length === 1 时停止，保护 Rn-1。
 * 如果降完所有非 Rn-1 的 round 还不够，最后降级 Rn-1。
 *
 * @param messages      当前 ModelMessage 数组
 * @param fallbacks     从旧到新排列的 RoundFallback（会被 shift 消费）
 * @param currentTokens 当前预估的 inputTokens
 * @param budget        预算（contextWindow × BUDGET_RATIO）
 * @returns result — 降级后的消息，tokensAfter — 降级后的 token 数，consumedCount — 本次消费的 fallback 数
 */
function compactRounds(
  messages: ModelMessage[],
  fallbacks: RoundFallback[],
  currentTokens: number,
  budget: number,
): { result: ModelMessage[]; tokensAfter: number; consumedCount: number } {
  let result = messages;
  let tokens = currentTokens;
  let consumedCount = 0;

  // 保留最后一个 fallback（Rn-1），只消费到倒数第二个
  while (fallbacks.length > 1 && tokens > budget) {
    tokens -= fallbacks[0].tokenReduction;
    result = applyFallback(result, fallbacks);
    consumedCount++;
  }

  // 所有非 Rn-1 都降完了还超 → 最后降级 Rn-1
  if (fallbacks.length === 1 && tokens > budget) {
    tokens -= fallbacks[0].tokenReduction;
    result = applyFallback(result, fallbacks);
    consumedCount++;
  }

  return { result, tokensAfter: tokens, consumedCount };
}

/** 消费 fallbacks 的第一个：替换对应区间 → 调整后续位置 */
function applyFallback(messages: ModelMessage[], fallbacks: RoundFallback[]): ModelMessage[] {
  const fb = fallbacks.shift()!;
  const result = [...messages.slice(0, fb.start), fb.summaryMessage, ...messages.slice(fb.start + fb.length)];

  const delta = fb.length - 1;
  for (const remaining of fallbacks) {
    if (remaining.start > fb.start) remaining.start -= delta;
  }

  return result;
}
