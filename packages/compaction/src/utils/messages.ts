/** Message 边界操作：文件 sanitize、UI → Model 转换和 role alternation 收口。 */

import { convertToModelMessages, type ModelMessage, type UIMessage } from "ai";
import type { ZodType } from "zod";

import { isPathFilePart } from "@aibuddy/common";
import { aiGenerateStructured } from "@aibuddy/ai";
import { getLogger } from "@aibuddy/logger";

import type { CompactionDeps, ToolCompactLlm } from "../contracts";

const compactLog = getLogger("tool-compact");

export { estimateTokens } from "../token-utils";

/** 为工具 compact hook 绑定压缩模型和 abort signal；失败时返回 null 供调用方 fallback。 */
export function createCompactionLlm(deps: CompactionDeps, signal?: AbortSignal): ToolCompactLlm {
  const modelId = typeof deps.compactionModel === "string" ? deps.compactionModel : deps.compactionModel.modelId;
  return async <T>(params: { schema: ZodType<T>; instructions: string; prompt: string }): Promise<T | null> => {
    try {
      const { output } = await aiGenerateStructured({
        usageSource: "compaction",
        model: deps.compactionModel,
        instructions: params.instructions,
        prompt: params.prompt,
        schema: params.schema,
        abortSignal: signal,
      });
      if (output) return output;
    } catch (error) {
      compactLog.warn("compact.llm_model_failed", { taskId: deps.taskId, modelId, error });
    }
    return null; // 失败 / 空 → 调用方降级到纯结构化压缩
  };
}

/**
 * 将只有 workspace path 的 file part 转为文本指针。AI SDK 要求标准 FileUIPart 带 URL，
 * 而沙箱文件应由模型通过 `read_file` 按需读取。
 */
export function sanitizeFileParts<T extends UIMessage>(message: T): T {
  if (message.role !== "user" || !Array.isArray(message.parts)) return message;
  const newParts = message.parts.flatMap((part) => {
    if (isPathFilePart(part)) {
      // path 相对 workspace root，由 agent 使用 read_file 读取。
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

/** 转换 UIMessage，并在唯一模型边界统一处理 path file 与连续同 role 消息。 */
export async function toModelMessages<T extends UIMessage>(messages: T[]): Promise<ModelMessage[]> {
  const modelMsgs = await convertToModelMessages(messages.map(sanitizeFileParts), { ignoreIncompleteToolCalls: true });
  return mergeConsecutiveSameRole(modelMsgs);
}

/**
 * 合并连续 user/assistant messages，满足 provider 的 role alternation 约束；tool message 保持独立，
 * 以保留 toolCallId 配对。合并后末尾来自 `msg`，因此优先使用其 providerOptions。
 */
export function mergeConsecutiveSameRole(modelMsgs: ModelMessage[]): ModelMessage[] {
  const out: ModelMessage[] = [];
  for (const msg of modelMsgs) {
    const last = out[out.length - 1];
    const sameRole = last && last.role === msg.role;
    const mergeable = msg.role === "user" || msg.role === "assistant";

    if (last && sameRole && mergeable) {
      // 兼容 string content，统一转为 text block。
      const lastContent = Array.isArray(last.content) ? last.content : [{ type: "text" as const, text: last.content }];
      const msgContent = Array.isArray(msg.content) ? msg.content : [{ type: "text" as const, text: msg.content }];

      // Message-level providerOptions 作用于末尾 block；合并后末尾来自 msg。
      const mergedProviderOptions = msg.providerOptions ?? last.providerOptions;

      // 同 role 的 content 联合兼容，合并后仍是合法 ModelMessage。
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
