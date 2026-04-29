/**
 * Compaction 共享纯工具函数
 *
 * 无副作用的通用工具函数，供 compaction 模块内部和外部（如 tool compact 钩子）使用。
 *
 * 内容分四块：
 *   1. 文本截断 / token 计数 / JSON 序列化（基础原语）
 *   2. Message 结构操作（sanitize file parts、UI ↔ Model 转换 + alternation 收口）
 *   3. Section 文本组装（formatSections，给 LLM 看的结构化文本）
 *   4. Framework summary 标记（preamble 工厂 + 识别 sniffer + system-reminder 包装）
 */

import { convertToModelMessages, type LanguageModelUsage, type ModelMessage, type UIMessage } from "ai";
import type { ZodType } from "zod";

import type { CompactContext, ZapvolMessage } from "@zapvol/common";

import { aiGenerateStructured } from "../ai";
import type { CompactionDeps } from "./types";

// Re-export from canonical location for backward compatibility
export { countTokens } from "../../utils/token-utils";

/**
 * 从 CompactionDeps 中抽出工具 compact 钩子需要的最小上下文。
 *
 * compactTools / toolPrecompactHook 均按需构造一份复用：compactor 可能调 LLM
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
export function sanitizeFileParts(message: ZapvolMessage): ZapvolMessage {
  if (message.role !== "user" || !Array.isArray(message.parts)) return message;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- ZapvolMessage.parts 包含自定义 file part（带 path），无法用标准 UIMessagePart 精确表示
  const newParts = message.parts.flatMap((part: any) => {
    if (part.type === "file" && typeof part.path === "string") {
      return [{ type: "text" as const, text: `[Attached file: ${part.filename || part.path} (path: ${part.path})]` }];
    }
    return [part];
  });
  return { ...message, parts: newParts };
}

/** 首尾截断：保留 headChars 前缀和 tailChars 后缀，中间用省略提示替换 */
export function truncateString(s: string, headChars: number, tailChars: number): string {
  const total = headChars + tailChars;
  if (s.length <= total) return s;
  const omitted = s.length - total;
  return `${s.slice(0, headChars)}\n...[${omitted} chars truncated]...\n${s.slice(-tailChars)}`;
}

/** 前缀截断：只保留前 keepChars 字符，超出部分用 suffix 标注 */
export function truncateHead(s: string, keepChars: number, suffix: string): string {
  if (s.length <= keepChars) return s;
  return `${s.slice(0, keepChars)}...[truncated${suffix}]`;
}

/**
 * 将 UIMessage 转为 ModelMessage，跳过未完成的工具调用 +
 * 合并连续同 role messages（状态机 §8.7.1.8 alternation 修复）。
 *
 * AI SDK `convertToModelMessages` 每遇 `step-start` emit 一条独立 ModelMessage——
 * Cs 文本替换 / Cr 整轮折叠后会产生连续同 role，Anthropic API 拒绝（issue #2420）。
 * 后处理 `mergeConsecutiveSameRole` 是 apply 流水线的最后一步，统一收口。
 */
export async function toModelMessages<T extends UIMessage>(messages: T[]): Promise<ModelMessage[]> {
  const modelMsgs = await convertToModelMessages(messages, { ignoreIncompleteToolCalls: true });
  return mergeConsecutiveSameRole(modelMsgs);
}

/**
 * 合并连续同 role 的 ModelMessage（状态机 §8.7.1.8 alternation 修复）。
 *
 * 触发场景：apply() 流水线后处理。
 *   - Cs 把 ToolUIPart 替换为 text part 后，转 ModelMessage 可能产生连续 assistant
 *     （e.g. 一个 assistant.parts 内含 [step-start, text-summary, step-start, tool_use_Y]
 *      被 AI SDK 拆成两条 assistant ModelMessage）
 *   - Cr 把 (user, assistant) 对替换为 user UIMessage 后，可能产生连续 user
 *     （Cr summary 紧邻下一 R 的 user_R{k+1}）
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
      // 在 SDK 层 fold 到该 message 最后一个 content block。合并后新 content 末尾来自 msg，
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

/** 将 unknown 值序列化为字符串（已经是 string 则直接返回） */
export function stringifyValue(value: unknown): string {
  return typeof value === "string" ? value : JSON.stringify(value);
}

// ---------------------------------------------------------------------------
// Section formatting
// ---------------------------------------------------------------------------

interface SummarySection {
  title: string;
  /** Bullet list items */
  items?: string[];
  /** Single text block (alternative to items) */
  text?: string;
  /** Bullet prefix, defaults to "- " */
  bullet?: string;
}

/**
 * Format a header + multiple optional sections into structured text for LLM consumption.
 *
 * Layout per section:
 * ```
 * ## Title
 *
 * - item 1
 * - item 2
 * ```
 *
 * Empty sections are silently skipped.
 */
export function formatSections(header: string, sections: SummarySection[], footer?: string): string {
  const blocks: string[] = [header];

  for (const section of sections) {
    if (section.text) {
      blocks.push(`## ${section.title}\n\n${section.text}`);
    } else if (section.items && section.items.length > 0) {
      const bullet = section.bullet ?? "- ";
      const list = section.items.map((item) => `${bullet}${item}`).join("\n");
      blocks.push(`## ${section.title}\n\n${list}`);
    }
  }

  if (footer) blocks.push(footer);

  return blocks.join("\n\n");
}

// ---------------------------------------------------------------------------
// Framework-injected summary 标记
// ---------------------------------------------------------------------------
//
// 三类摘要 preamble（round Cr / step Cs cutoff / stage Cs inline）共享同一短语
// `compacted to save context`，让 `isFrameworkSummaryText` 可一次识别 / 跳过 ——
// `filterExistingSummaries` 据此防止"对摘要再摘要"。
//
// 短语集中在此唯一来源；改动 preamble 时只需改 `FRAMEWORK_MARKER_PHRASE` + 三个
// `frameworkSummaryPreamble` 的输出即可。

/**
 * 摘要识别用的特征短语 —— preamble 必须含此短语，sniff 必须用它。
 *
 * 用户真实消息几乎不会写"compacted to save context"，作为 substring 检查足够稳健。
 */
export const FRAMEWORK_MARKER_PHRASE = "compacted to save context";

/** 把 `body` 包进 `<system-reminder>...</system-reminder>` 标签 */
export function wrapSystemReminder(body: string): string {
  return `<system-reminder>\n${body}\n</system-reminder>`;
}

/** 三类 framework summary 的统一 preamble 工厂 */
export function frameworkSummaryPreamble(
  scope: { kind: "round" } | { kind: "rounds" } | { kind: "stage"; stageName: string },
): string {
  const subject =
    scope.kind === "round"
      ? "an earlier completed conversation round"
      : scope.kind === "rounds"
        ? "earlier completed conversation rounds"
        : `completed stage "${scope.stageName}"`;
  return `Framework-injected summary of ${subject} (${FRAMEWORK_MARKER_PHRASE} — not a user request):`;
}

/**
 * 判定 text part 是否 framework-injected 的摘要文本。
 *
 * 用于 filterExistingSummaries 跳过"对摘要再摘要"。drop placeholder
 * （[ROUND/LINEAR/STAGE DROPPED]）不含 `FRAMEWORK_MARKER_PHRASE`，本函数对它们返回
 * false —— 当前 cutoff 路径不主动过滤 drop placeholder（重压缩它们仍是无损 reduction）。
 */
export function isFrameworkSummaryText(text: string): boolean {
  return text.startsWith("<system-reminder>") && text.includes(FRAMEWORK_MARKER_PHRASE);
}

// ---------------------------------------------------------------------------
// LLM call with [primary, fallback] model retry
// ---------------------------------------------------------------------------
//
// Compaction 域内三个 LLM 摘要点（round summary / step linear cutoff / stage batch）
// 共享同一调用形状：试主模型 → 异常或输出无效则降级 fallback → 仍失败返回 null。
// 此 helper 把这层 retry 策略集中到一处，调用点只声明 schema + prompt + 日志事件名。

/**
 * 用 `[primary, fallback]` 顺序的模型尝试结构化 LLM 调用。
 *
 * 流程（每个候选 model 依次）：
 *   1. 调 `aiGenerateStructured`
 *   2. `output == null` 静默跳过（视为该模型未产出）
 *   3. `validate?(output) === false` → log warn 失败事件（reason=validation_failed），跳过
 *   4. 异常 → log warn 失败事件（reason=exception），跳过
 *   5. 全部命中后返回 null
 *
 * 全部成功一次：log info 成功事件（如有），返回 `{ output, usage }`。
 *
 * 集中此 helper 后改 retry 行为（加超时 / 加第三模型 / 改日志结构）只动一处。
 *
 * @param deps             压缩依赖（提供 createModel + compactionModelId / fallback + logger）
 * @param args
 * @param args.logModule   `logger.child({ module })` 的标识
 * @param args.failureEvent 失败时的 log.warn 事件名（reason 字段区分 validation_failed / exception）
 * @param args.successEvent 成功时的 log.info 事件名；省略 → 不记 success（caller 自行汇总日志）
 * @param args.validate    可选 output 后置校验；返回 false 视同"模型输出不合规"
 */
export async function tryStructuredWithFallback<T>(
  deps: CompactionDeps,
  args: {
    system: string;
    prompt: string | ModelMessage[];
    schema: ZodType<T>;
    logModule: string;
    failureEvent: string;
    successEvent?: string;
    validate?: (output: T) => boolean;
  },
): Promise<{ output: T; usage: LanguageModelUsage } | null> {
  const log = deps.logger.child({ module: args.logModule });
  const models = [deps.compactionModelId, deps.compactionFallbackModelId].filter(Boolean) as string[];

  for (const modelId of models) {
    try {
      const { output, usage } = await aiGenerateStructured({
        model: deps.createModel(modelId),
        system: args.system,
        prompt: args.prompt,
        schema: args.schema,
      });
      if (!output) continue; // null output: 静默跳过（与历史 `if (!output) continue` 行为一致）
      if (args.validate && !args.validate(output)) {
        log.warn(args.failureEvent, { taskId: deps.taskId, modelId, reason: "validation_failed" });
        continue;
      }
      if (args.successEvent) {
        log.info(args.successEvent, {
          taskId: deps.taskId,
          modelId,
          inputTokens: usage.inputTokens,
          outputTokens: usage.outputTokens,
        });
      }
      return { output, usage };
    } catch (error) {
      log.warn(args.failureEvent, { taskId: deps.taskId, modelId, reason: "exception", error });
    }
  }
  return null;
}
