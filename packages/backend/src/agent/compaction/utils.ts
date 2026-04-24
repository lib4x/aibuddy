/**
 * Compaction 共享纯工具函数
 *
 * 无副作用的通用工具函数，供 compaction 模块内部和外部（如 tool compact 钩子）使用。
 */

import { convertToModelMessages, type ModelMessage, type UIMessage } from "ai";

import type { CompactContext, ZapvolMessage } from "@zapvol/common";

import type { CompactionDeps } from "./types";

// Re-export from canonical location for backward compatibility
export { estimateTokens } from "../../utils/token-utils";

/**
 * 从 CompactionDeps 中抽出工具 compact 钩子需要的最小上下文。
 *
 * truncateTools / precompactHook 均按需构造一份复用：compactor 可能调 LLM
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

/** 将 UIMessage 转为 ModelMessage，跳过未完成的工具调用 */
export function toModelMessages<T extends UIMessage>(messages: T[]): Promise<ModelMessage[]> {
  return convertToModelMessages(messages, { ignoreIncompleteToolCalls: true });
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
