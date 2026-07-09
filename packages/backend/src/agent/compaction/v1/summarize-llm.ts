/**
 * 增量叙事 summarize —— 执行把一个新 turn summarize 进当前 rolling summary 的 LLM 调用
 * (primary → fallback 模型)。
 *
 * 文本生成(非结构化):模型输出 <analysis> 草稿区 + 一段 <summary> 块;我们只保留 <summary> 文本。
 * 输入是增量的(prior summary + 一个 turn)。
 *
 * 成功 → 更新后的 summary 叙事 + 由哪个模型 tier 产出。
 * 全部失败 → `null`;`summarize.ts` 回退为沿用 prior summary。
 */

import type { LanguageModelUsage } from "ai";

import { getLogger } from "../../../logger";
import type { ToolCompactionRepository } from "../../../repositories/tool-compaction-repository";
import { aiGenerateText } from "../../ai";
import {
  buildSummarizeUserPrompt,
  CC_SYSTEM_PROMPT,
  ROLLING_SYSTEM_PROMPT,
  SUMMARY_BUDGET_TOKENS,
} from "../summarize-constitution";
import type { CompactionDeps, Turn } from "../types";
import type { LlmTier } from "../utils/llm";
import { estimateTokens } from "../utils/messages";
import { extractSummaryBlock } from "../utils/transcript";
import { evictTurnForSummary } from "./evict-input";

const log = getLogger("compaction.summarize");

/**
 * summarize 输入的 budget 预留。turn 文本必须在 COMPACTION 模型的窗口里给 prompt 脚手架、
 * 携带的 prior summary,以及模型写出的 summary 输出留出空间:
 *
 *   turnBudget = W_compaction − scaffold − output − safety − prevSummary
 *
 * `W_compaction` 是 compaction 模型自身的窗口(`deps.compactionModel.contextWindow`)。
 */
const SUMMARIZE_SCAFSUMMARIZE_RESERVE_TOKENS = 2000;
const SUMMARIZE_OUTPUT_RESERVE_TOKENS = SUMMARY_BUDGET_TOKENS;
const SUMMARIZE_SAFETY_BUFFER_TOKENS = 2000;
/** floor —— 即便窗口极小 / 配置有误,也绝不把一个 turn 压到此值以下。 */
const MIN_SUMMARIZE_INPUT_BUDGET_TOKENS = 8000;

/** 给定 compaction 窗口,turn 文本在 summarize prompt 中可占用的 token 数。 */
function computeSummarizeInputBudget(deps: CompactionDeps, prevSummary: string): number {
  const window = deps.compactionModel.contextWindow;
  // 缺失 / NaN 的窗口必须 fail-open 到 floor,而非把 NaN 传播下去:NaN 的 budget 会让
  // `evictTurnForSummary` 里所有尺寸比较都为 false,于是超大的 turn 永远不会被 reduce,
  // 而是悄悄把 summarize 撑溢出。
  if (!Number.isFinite(window) || window <= 0) return MIN_SUMMARIZE_INPUT_BUDGET_TOKENS;
  const prevTokens = estimateTokens(prevSummary);
  const budget =
    window -
    SUMMARIZE_SCAFSUMMARIZE_RESERVE_TOKENS -
    SUMMARIZE_OUTPUT_RESERVE_TOKENS -
    SUMMARIZE_SAFETY_BUFFER_TOKENS -
    prevTokens;
  return Math.max(MIN_SUMMARIZE_INPUT_BUDGET_TOKENS, budget);
}

export interface TryLlmSummarizeParams {
  deps: CompactionDeps;
  /** 直接注入(不在 deps 上);转发给 `evictTurnForSummary` 的 tool-compactor。 */
  toolCompactionRepo?: ToolCompactionRepository;
  /** 当前 rolling summary 叙事(首次 summarize 时为空串)。 */
  prevSummary: string;
  /** 已 sanitize 的 turn。 */
  newTurn: Turn;
  /**
   * `rolling`(默认)—— 把该 turn summarize 进累积 summary(`prevSummary`)。
   * `cc` —— 仅供 A/B 测试:在 rolling 机制上用 CC 9-section prompt 做 fold(prev summary
   * + 本 turn)。无 Σ-cap 降级。不是生产 engine。
   */
  mode?: "rolling" | "cc";
}

/**
 * 执行 primary → fallback 模型链。返回更新后的 summary 叙事;两个 tier 都失败
 * (网络 / 空 / 异常)时返回 `null`。
 */
export async function tryLlmSummarize(
  params: TryLlmSummarizeParams,
): Promise<{ summary: string; tier: LlmTier; usage: LanguageModelUsage; modelId: string } | null> {
  const { deps } = params;
  const cc = params.mode === "cc";

  // Σ-cap 作用于 rolling 累积 summary;cc 仅用于测试。
  const prevTokens = estimateTokens(params.prevSummary);
  const overBudget = !cc && prevTokens > SUMMARY_BUDGET_TOKENS;
  if (overBudget) {
    log.info("compaction.summarize_over_budget", {
      taskId: deps.taskId,
      prevTokens,
      budget: SUMMARY_BUDGET_TOKENS,
    });
  }

  // 在渲染 turn 文本之前先把它约束到 compaction 模型的窗口内,这样一个超大的单 turn
  // 就无法把两个 tier 都撑溢出而落到 heuristic floor。只执行一次(非每 tier);常见情形是
  // reducer 内部的空操作提前返回。
  const turnBudget = computeSummarizeInputBudget(deps, params.prevSummary);
  const reduction = await evictTurnForSummary(deps, params.newTurn, turnBudget, params.toolCompactionRepo);
  if (reduction.reduced) {
    log.info("compaction.summarize_turn_reduced", {
      taskId: deps.taskId,
      budget: turnBudget,
      tokensBefore: reduction.tokensBefore,
      tokensAfter: reduction.tokensAfter,
    });
  }
  const turnToSummarize = reduction.turn;

  // 当前日期 —— prompt 用来给时效性 findings 打标"(as of <date>)"的每次调用时序锚值。
  // UTC 日期已足够做陈旧性锚定;system prompt 持有那条(cache-stable)规则,只有这个值是每次调用变化的。
  const nowDate = new Date().toISOString().slice(0, 10);

  const system = cc ? CC_SYSTEM_PROMPT : ROLLING_SYSTEM_PROMPT;
  const prompt = buildSummarizeUserPrompt({
    prevSummary: params.prevSummary,
    newTurn: turnToSummarize,
    nowDate,
    overBudget,
  });

  const models: { modelId: string; tier: LlmTier }[] = [];
  models.push({ modelId: deps.compactionModel.id, tier: "primary" });
  if (deps.compactionFallbackModelId) models.push({ modelId: deps.compactionFallbackModelId, tier: "fallback" });

  for (const { modelId, tier } of models) {
    try {
      const { text, usage } = await aiGenerateText({
        model: deps.createModel(modelId),
        instructions: system,
        prompt,
      });
      const summary = extractSummaryBlock(text);
      if (summary.trim().length > 0) {
        log.info("compaction.summarize_llm_ok", {
          taskId: deps.taskId,
          modelId,
          tier,
          summaryChars: summary.length,
          inputTokens: usage.inputTokens,
          outputTokens: usage.outputTokens,
        });
        return { summary, tier, usage, modelId };
      }
      log.warn("compaction.summarize_llm_empty", { taskId: deps.taskId, modelId, tier });
    } catch (error) {
      log.warn("compaction.summarize_llm_failed", { taskId: deps.taskId, modelId, tier, error });
    }
  }
  return null;
}
