/**
 * Tier D —— D2 hard failure（状态机 §8.4.5 末段）
 *
 * 4 层压缩 (Ct → Cs → Cr → D) 跑完仍超 budget 时抛 `ContextLengthError`，
 * 由 agent 主循环捕获 → 终止 round / 切大窗口模型 / 提示用户。
 *
 * Drop 的另两类（D1 placeholder）按 tier 归位：
 *   - Cs B 路径失败 → `tiers/segment.ts` 的 `makeDropStageSummary` / `makeDropLinearPlaceholder`
 *   - Cr 缓存丢失 → `tiers/round.ts` 的 `makeRoundDropPlaceholder`
 *   - 顶层 tool drop → `tiers/tool.ts` 的 `dropTools` + `makeDropToolCacheEntry`
 *
 * 命名对齐工业惯例：OpenAI / Anthropic 都用 `context_length_exceeded` 作为错误码。
 */

/** D2 硬失败：drop 后仍超 budget。抛给 agent 主循环捕获。 */
export class ContextLengthError extends Error {
  readonly estimatedTokens: number;
  readonly budget: number;
  readonly target: number;

  constructor(estimatedTokens: number, budget: number, target: number) {
    super(
      `Context length exceeded: ${estimatedTokens} > ${budget} after all D-tier fallbacks ` +
        `(target=${target}). Agent main loop must handle: terminate round / switch to larger model.`,
    );
    this.name = "ContextLengthError";
    this.estimatedTokens = estimatedTokens;
    this.budget = budget;
    this.target = target;
  }
}

/**
 * 结构化错误码 —— 与 ContextLengthError 1:1 映射。
 * 字面值 `context_length_exceeded` 对齐 OpenAI / Anthropic，客户端可与上游 SDK 错误码同源处理。
 */
export const CONTEXT_LENGTH_CODE = "context_length_exceeded" as const;

export interface ContextLengthDescription {
  code: typeof CONTEXT_LENGTH_CODE;
  /** 给最终用户看的、不含调试细节的人话提示 */
  userMessage: string;
  /** 给 ops / log 用的结构化数据，便于排查 */
  logContext: { estimatedTokens: number; budget: number; target: number };
}

/** 类型守卫：判别一个 unknown 错误是否是 D2 context length 超限 */
export function isContextLengthError(error: unknown): error is ContextLengthError {
  return error instanceof ContextLengthError;
}

/**
 * 把 ContextLengthError 转成调用方友好的结构化描述。
 *
 * 用法：所有 runAgentRound 调用方在 onError / catch 中先 isContextLengthError 判别，
 * 命中则用本函数生成 userMessage 和 logContext，避免把 raw stack message 暴给最终用户。
 */
export function describeContextLength(error: ContextLengthError): ContextLengthDescription {
  return {
    code: CONTEXT_LENGTH_CODE,
    userMessage:
      `Conversation exceeded the context length budget (estimated ${error.estimatedTokens} tokens > ${error.budget} budget). ` +
      `Try starting a new task, switching to a larger-context model, or simplifying the request.`,
    logContext: {
      estimatedTokens: error.estimatedTokens,
      budget: error.budget,
      target: error.target,
    },
  };
}
