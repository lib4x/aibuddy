/**
 * Transcript 序列化 + summary 块抽取 —— 共享的 compaction utils。
 *
 * 从（已移除的）v2 引擎迁来；供 rolling summarization 用来 (a) 把一个 turn 渲染成
 * 供 summary LLM 用的纯文本 transcript，以及 (b) 从模型的 `<analysis>`/`<summary>`
 * 响应中抽出 `<summary>` 块。
 */

import { isToolUIPart } from "ai";

import type { AppMessagePart, AppUIMessage } from "@zapvol/common";

import { stringifyValue } from "./text";

// summarization transcript 的工具 I/O 上限。summarize 只需一次工具调用的要点
//（跑了什么 + 关键结果），而非其完整字节 —— raw 仍可经 view_turn 回取。在此对臃肿的
// 工具阶段设上限，为 summarize INPUT 定界（Σ-cap 的另一半，与 prev-summary budget 并列），
// 使一个含巨量工具输出的 turn 不会撑爆 compaction 模型的窗口。
const MAX_TOOL_OUTPUT_CHARS = 4000;
const MAX_TOOL_INPUT_CHARS = 2000;

/** 将 `s` 前缀截断到 `max` 字符并带 recovery marker。供 summarize transcript 渲染
 *  与 v3 的 per-part summarizer 输入共享。 */
export function cap(s: string, max: number): string {
  return s.length <= max ? s : `${s.slice(0, max)}…[truncated ${s.length - max} chars; view_turn to recover]`;
}

/**
 * 抽出 `<summary>` 块，丢弃 `<analysis>` scratchpad。
 *
 * 优雅降级：若无 `<summary>` 标签，则剥掉任何 `<analysis>` 块并返回其余部分
 *（这样仍能拿到模型文本而非空）。
 */
export function extractSummaryBlock(text: string): string {
  const match = text.match(/<summary>([\s\S]*?)<\/summary>/i);
  if (match) return match[1].trim();
  const stripped = text.replace(/<analysis>[\s\S]*?<\/analysis>/gi, "").trim();
  return stripped.length > 0 ? stripped : text.trim();
}

/**
 * 将 messages 序列化为供 summary 调用用的纯文本 transcript。
 * 文本 part 原样渲染；工具 part 渲染为 `[tool NAME] input → output`
 *（被 micro-compact 的输出显示其占位符 —— summarizer 不应重新展开已清空的大块内容）。
 * reasoning / data / file / step part 作为过程噪声丢弃。
 */
export function formatTranscript(messages: readonly AppUIMessage[]): string {
  const lines: string[] = [];
  for (const msg of messages) {
    const role = msg.role.toUpperCase();
    for (const part of msg.parts) {
      const rendered = renderPart(part);
      if (rendered !== null) lines.push(`${role}: ${rendered}`);
    }
  }
  return lines.join("\n");
}

function renderPart(part: AppMessagePart): string | null {
  const type = (part as { type?: unknown }).type;

  if (type === "text") {
    const text = (part as { text?: unknown }).text;
    return typeof text === "string" && text.length > 0 ? text : null;
  }

  if (isToolUIPart(part) && typeof type === "string" && type.startsWith("tool-")) {
    const toolName = type.slice("tool-".length);
    const input = (part as { input?: unknown }).input;
    const output = (part as { output?: unknown }).output;
    const inputStr = cap(stringifyValue(input), MAX_TOOL_INPUT_CHARS);
    if ((part as { state?: unknown }).state === "output-available") {
      return `[tool ${toolName}] input: ${inputStr} → output: ${cap(stringifyValue(output), MAX_TOOL_OUTPUT_CHARS)}`;
    }
    return `[tool ${toolName}] input: ${inputStr} (no output)`;
  }

  return null;
}
