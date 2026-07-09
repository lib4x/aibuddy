/** Message 结构操作：sanitize、UI ↔ Model 转换 + alternation 收口 */

import { convertToModelMessages, type ModelMessage, type UIMessage } from "ai";
import type { ZodType } from "zod";

import { isPathFilePart, type AppMessage } from "@zapvol/common";

import { getLogger, type Logger } from "../../../logger";
import { aiGenerateStructured } from "../../ai";
import type { ToolCompactLlm } from "../../tools";
import type { CompactionDeps } from "../types";

const compactLog = getLogger("tool-compact");

export { estimateTokens } from "../../../utils/token-utils";

/**
 * 切出 raw window —— `anchor`（summary 覆盖到的那个 turn）之后的所有 non-meta 消息。
 * 两个引擎的读路径（rolling + segmented）共享，因此 meta 过滤 + dangling-anchor 处理
 * 集中在一处。
 *
 * - `anchor === null` → 全部 non-meta（尚无 summary / 冷启动）。
 * - 找到 anchor → 严格在其之后的一切（anchor turn 已被 summarize）。
 * - 未找到 anchor → 全部 non-meta + warn（dangling；append-only 下本不应发生）。
 *   `eventKey` 让各 caller 保留自己的 log event 名。
 */
export function sliceRawWindow(
  messages: readonly AppMessage[],
  anchor: string | null,
  taskId: string,
  log: Logger,
  eventKey = "compaction.raw_anchor_missing",
): AppMessage[] {
  const nonMeta = messages.filter((m) => m.role !== "meta");
  if (!anchor) return nonMeta;

  const idx = messages.findIndex((m) => m.id === anchor);
  if (idx === -1) {
    log.warn(eventKey, { taskId, anchor });
    return nonMeta;
  }
  return messages.slice(idx + 1).filter((m) => m.role !== "meta");
}

/**
 * 为工具 `compact` 钩子绑定 `ToolCompactLlm` —— "用压缩模型跑一次结构化输出"这一能力。模型工厂、主 / 兜底 model id、以及本次调用的 `signal` 全闭包在此,
 * 工具侧看不到任何模型 plumbing。每次工具压缩按需构造(闭包住该次的 `signal`);廉价。
 */
export function createCompactionLlm(deps: CompactionDeps, signal?: AbortSignal): ToolCompactLlm {
  // 主 → 兜底两档,过滤掉未配置的。
  const models = [deps.compactionModel.id, deps.compactionFallbackModelId].filter(
    (m): m is string => typeof m === "string" && m.length > 0,
  );
  return async <T>(params: { schema: ZodType<T>; instructions: string; prompt: string }): Promise<T | null> => {
    for (const modelId of models) {
      try {
        const { output } = await aiGenerateStructured({
          model: deps.createModel(modelId),
          instructions: params.instructions,
          prompt: params.prompt,
          schema: params.schema,
          abortSignal: signal,
        });
        if (output) return output;
      } catch (error) {
        compactLog.warn("compact.llm_model_failed", { taskId: deps.taskId, modelId, error });
      }
    }
    return null; // 两档都失败 / 空 → 调用方降级到纯结构化压缩
  };
}

/**
 * 将 user 消息中 path 型 file part 转为 text part。
 *
 * AI SDK 的 convertToModelMessages 期望 FileUIPart 有 url（data URL/blob URL），
 * 沙箱上传的文件只有 path，会 `new URL(undefined)` 抛 "Invalid URL"（老实现是 data: undefined
 * 后静默丢失）。转为 text 后，模型可通过 read_file 工具按需访问文件（字节由 orchestrator 在
 * run 起手 seed 进沙箱）。
 *
 * 由 `toModelMessages` 在模型边界统一调用 —— 不再要求各 caller 记得先 sanitize（见该函数注释）。
 * Generic 保留输入 narrow 类型，`{...message} as T` 收口 part 联合的扩展成员（AppFilePart）。
 */
export function sanitizeFileParts<T extends UIMessage>(message: T): T {
  if (message.role !== "user" || !Array.isArray(message.parts)) return message;
  // path 型 file part 是项目对标准 UIMessagePart 联合的扩展（见 @zapvol/common 的
  // AppFilePart）—— isPathFilePart 收口了判定，避免在此处再裸碰 part 字段。
  const newParts = message.parts.flatMap((part) => {
    if (isPathFilePart(part)) {
      // `path` 是 workspace 相对路径（如 `uploads/<id>/<name>`）；agent 用
      // `read_file` 读取（相对路径在 workspace root 下解析）。
      const name = part.filename || part.path;
      return [
        {
          type: "text" as const,
          text: `[Attached file: ${name} — in your workspace at \`${part.path}\`. Use read_file (or shell) to open it.]`,
        },
      ];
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
 *
 * 前处理 `sanitizeFileParts`：path 型 file part（沙箱上传）无 url，convertToModelMessages 会
 * `new URL(undefined)` 抛 "Invalid URL"。这是模型边界的硬不变式（跟引擎无关），所以在这个唯一
 * 收口 convertToModelMessages 的 seam 上统一转 text —— 两个引擎（rolling / segmented）、step 重投影
 * 全覆盖，caller 不必各自记得先 sanitize。
 */
export async function toModelMessages<T extends UIMessage>(messages: T[]): Promise<ModelMessage[]> {
  const modelMsgs = await convertToModelMessages(messages.map(sanitizeFileParts), { ignoreIncompleteToolCalls: true });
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
 *     markPrefixCacheBoundary 在此之后运行，不受影响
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
