/**
 * Agent 主循环 boundary errors。
 *
 * 与 agent-host（task-orchestrator / chat-execution-service / agent-handler）的契约。
 * 这里的错误专门用于跨过 agent 边界、被宿主层 catch + 翻译给最终用户。
 *
 * 当前唯一成员 `ContextLengthError`：错误码 `context_length_exceeded` 对齐
 * OpenAI / Anthropic 工业惯例，宿主可与上游 SDK 错误同源处理。当前由 compaction
 * step-compactor 在 4 层压缩跑完仍超 budget 时抛（状态机 §8.4.5 D2）。未来若新增
 * throw 点（如上游 SDK 400 翻译、pre-flight 拒绝），应复用本错误以保 main-loop
 * 处理路径单一。
 */

/** Context length 超限：agent 主循环必须捕获 → 终止 round / 切大窗口模型 / 提示用户。 */
export class ContextLengthError extends Error {
  readonly estimatedTokens: number;
  readonly budget: number;
  readonly target: number;

  constructor(estimatedTokens: number, budget: number, target: number) {
    super(
      `Context length exceeded: ${estimatedTokens} > ${budget} after compaction exhausted all fallbacks ` +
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

/** 类型守卫：判别一个 unknown 错误是否是 context length 超限 */
export function isContextLengthError(error: unknown): error is ContextLengthError {
  return error instanceof ContextLengthError;
}

/**
 * 把 ContextLengthError 转成调用方友好的结构化描述。
 *
 * 用法：所有 startAgentRound 调用方在 onError / catch 中先 isContextLengthError 判别，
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
