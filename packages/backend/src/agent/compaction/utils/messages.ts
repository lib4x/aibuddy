/** Message 结构操作：sanitize、UI ↔ Model 转换 + alternation 收口 */

import { convertToModelMessages, type ModelMessage, type UIMessage } from "ai";

import type { ZapvolMessage } from "@zapvol/common";

import type { CompactContext } from "../../tools/types";
import type { CompactionDeps } from "../types";

export { estimateTokens } from "../../../utils/token-utils";

/**
 * 从 CompactionDeps 中抽出工具 compact 钩子需要的最小上下文。
 *
 * compactTools / onToolCallFinish 均按需构造一份复用：compactor 可能调 LLM
 * （createModel + compactionModelId + 可选 fallback），也可能只读 logger。
 */
export function makeCompactContext(deps: CompactionDeps): CompactContext {
  return {
    createModel: deps.createModel,
    compactionModelId: deps.compactionModelId,
    compactionFallbackModelId: deps.compactionFallbackModelId,
    logger: deps.logger,
  };
}

/**
 * 将 user 消息中 path 型 file part 转为 text part。
 *
 * AI SDK 的 convertToModelMessages 期望 FileUIPart 有 url（data URL/blob URL），
 * 沙箱上传的文件只有 path，会导致 data: undefined，模型报错。
 * 转为 text 后，模型可通过 read_file 工具按需访问文件。
 */
/**
 * Generic 保留输入 narrow 类型 —— 调用方 `sanitizeFileParts(turn.user)` 时返回类型仍是
 * `Turn["user"]`(而不是 broad `ZapvolMessage`),让后续 toModelMessages 类型契合。
 */
export function sanitizeFileParts<T extends ZapvolMessage>(message: T): T {
  if (message.role !== "user" || !Array.isArray(message.parts)) return message;
  // ZapvolMessage.parts 包含自定义 file part（带 path），无法用标准 UIMessagePart 精确表示
  const newParts = message.parts.flatMap((part: any) => {
    if (part.type === "file" && typeof part.path === "string") {
      return [{ type: "text" as const, text: `[Attached file: ${part.filename || part.path} (path: ${part.path})]` }];
    }
    return [part];
  });
  return { ...message, parts: newParts } as T;
}

/**
 * 将 UIMessage 转为 ModelMessage，跳过未完成的工具调用 +
 * 合并连续同 role messages（alternation 修复）。
 *
 * AI SDK `convertToModelMessages` 每遇 `step-start` emit 一条独立 ModelMessage——
 * Cs 文本替换 / turn 整轮替换后会产生连续同 role，Anthropic API 拒绝（issue #2420）。
 * 后处理 `mergeConsecutiveSameRole` 是 apply 流水线的最后一步，统一收口。
 */
export async function toModelMessages<T extends UIMessage>(messages: T[]): Promise<ModelMessage[]> {
  const modelMsgs = await convertToModelMessages(messages, { ignoreIncompleteToolCalls: true });
  return mergeConsecutiveSameRole(modelMsgs);
}

/**
 * 合并连续同 role 的 ModelMessage（alternation 修复）。
 *
 * 触发场景：apply() 流水线后处理。
 *   - Cs 把 ToolUIPart 替换为 text part 后，转 ModelMessage 可能产生连续 assistant
 *     （e.g. 一个 assistant.parts 内含 [step-start, text-summary, step-start, tool_use_Y]
 *      被 AI SDK 拆成两条 assistant ModelMessage）
 *   - turn replace 把 (user, assistant) 对替换为 user UIMessage 后，可能产生连续 user
 *     （turn summary 紧邻下一 R 的 user_R{k+1}）
 *
 * Anthropic API 拒绝连续同 role messages（issue #2420）。本函数在 apply 末尾合并。
 *
 * 仅合并 user / assistant；tool message 不合并 —— 每条 tool result 必须独立保留 toolCallId
 * 以正确配对其 tool_use。
 *
 * 副作用约定：
 *   - 合并时保留 last.providerOptions（cache_control 等元数据），丢弃 msg.providerOptions
 *   - 对压缩内部使用合理（emitted summary 通常不带 providerOptions）；
 *     applyCacheControl 在此之后运行，不受影响
 *
 * 性能：单遍 O(n)，无昂贵操作。
 *
 * 幂等性：在已经合法 alternating 的输入上运行返回等价结果（不会"过度合并"）。
 */
export function mergeConsecutiveSameRole(modelMsgs: ModelMessage[]): ModelMessage[] {
  const out: ModelMessage[] = [];
  for (const msg of modelMsgs) {
    const last = out[out.length - 1];
    const sameRole = last && last.role === msg.role;
    const mergeable = msg.role === "user" || msg.role === "assistant";

    if (last && sameRole && mergeable) {
      // 同 role 合并：content 数组类型必同（user-only or assistant-only）
      // 兼容 string content：统一转为单个 text block
      const lastContent = Array.isArray(last.content) ? last.content : [{ type: "text" as const, text: last.content }];
      const msgContent = Array.isArray(msg.content) ? msg.content : [{ type: "text" as const, text: msg.content }];

      // providerOptions 合并：消息级 providerOptions（如 cacheControl）
      // AI SDK 把消息级 providerOptions 应用到该 message 最后一个 content block。合并后新 content 末尾来自 msg,
      // 所以 msg.providerOptions（如设）才是对新末尾正确的 metadata，优先；否则用 last.providerOptions
      // 作为 fallback（兼容只有 last 有 PO 的场景）。
      const mergedProviderOptions = msg.providerOptions ?? last.providerOptions;

      // 类型断言：同 role 内 content 元素类型一致，spread 后仍是合法 ModelMessage
      out[out.length - 1] = {
        ...last,
        content: [...lastContent, ...msgContent],
        ...(mergedProviderOptions !== undefined ? { providerOptions: mergedProviderOptions } : {}),
      } as ModelMessage;
    } else {
      out.push(msg);
    }
  }
  return out;
}
