/**
 * 把一个完成的 turn summarize 进 summary payload。通过 `./summarize-llm` 做 LLM summarize
 * (prior summary + 本 turn);LLM 失败时沿用 prior summary(heuristic floor)。
 *
 * 不变式:绝不抛异常,绝不返回 null。
 */

import type { FallbackTier, RollingSummaryPayload } from "@zapvol/common";

import { getLogger } from "../../../logger";
import type { ToolCompactionRepository } from "../../../repositories/tool-compaction-repository";
import type { CompactionDeps, Turn } from "../types";
import { sanitizeForLLM } from "../utils/sanitize";
import { tryLlmSummarize } from "./summarize-llm";

const log = getLogger("compaction.summarize");

export function emptyPayload(): RollingSummaryPayload {
  return { summary: "" };
}

export interface SummarizeParams {
  deps: CompactionDeps;
  /** 直接注入(不在 deps 上);贯穿到 summarize 路径的 tool-compactor。 */
  toolCompactionRepo?: ToolCompactionRepository;
  assistantId: string;
  /** 上一个 rolling generation 的 payload;首次 summarize 时为 null。 */
  prevPayload: RollingSummaryPayload | null;
  newTurn: Turn;
  /**
   * `rolling`(默认)—— summarize 进累积叙事。`cc` —— 仅供 A/B 测试:在 rolling 机制上
   * 用 CC 9-section prompt 做 fold(replay 工具 / `--prompt cc`)。
   */
  mode?: "rolling" | "cc";
}

export interface SummarizeResult {
  payload: RollingSummaryPayload;
  fallbackTier: FallbackTier;
  /** compaction 模型的用量(成本核算)。落到 heuristic floor(无 LLM 调用)时全为 null。 */
  inputTokens: number | null;
  outputTokens: number | null;
  cachedInputTokens: number | null;
  modelId: string | null;
}

/**
 * 把 `newTurn` summarize 进 `prevPayload`,产出下一个累积 payload。
 *
 * `summary` 由 LLM 增量 summarize(prior summary + 本 turn);LLM 失败时沿用 prior summary
 * (heuristic floor)。`fallbackTier` 反映由哪个 tier 产出。
 */
export async function summarizeTurn(params: SummarizeParams): Promise<SummarizeResult> {
  const prev = params.prevPayload ?? emptyPayload();
  const safeTurn = sanitizeForLLM(params.newTurn);

  // 增量叙事 summarize(prior summary + 本 turn),primary → fallback。
  try {
    const llm = await tryLlmSummarize({
      deps: params.deps,
      toolCompactionRepo: params.toolCompactionRepo,
      prevSummary: prev.summary,
      newTurn: safeTurn,
      mode: params.mode,
    });
    if (llm) {
      return {
        payload: { summary: llm.summary },
        fallbackTier: llm.tier,
        inputTokens: llm.usage.inputTokens ?? null,
        outputTokens: llm.usage.outputTokens ?? null,
        cachedInputTokens: llm.usage.inputTokenDetails?.cacheReadTokens ?? null,
        modelId: llm.modelId,
      };
    }
  } catch (error) {
    // tryLlmSummarize 应吞掉异常并返回 null;任何逃逸到这里的抛出都是代码 bug ——
    // 记录日志并落到 heuristic floor(绝不阻塞)。
    log.warn("compaction.summarize_llm_threw", {
      taskId: params.deps.taskId,
      assistantId: params.assistantId,
      error,
    });
  }

  // heuristic floor —— 两个 LLM tier 都失败。原样沿用 prior summary。
  return {
    payload: { summary: prev.summary },
    fallbackTier: "heuristic",
    inputTokens: null,
    outputTokens: null,
    cachedInputTokens: null,
    modelId: null,
  };
}
