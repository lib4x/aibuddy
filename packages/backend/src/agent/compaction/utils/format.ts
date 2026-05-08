/** Section 文本组装 + Framework summary 标记 */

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

/**
 * 把 `body` 包进 `<task_reminder>...</task_reminder>` 标签。
 *
 * 标签字面量是应用协议(见三大 system prompt 的 `<task_reminder>` 声明),不是
 * Anthropic 训练里的 system 通道。模型把它视为 runtime-authoritative,
 * 不会触发"疑似 prompt injection"反射。
 */
export function wrapTaskReminder(body: string): string {
  return `<task_reminder>\n${body}\n</task_reminder>`;
}

/**
 * 三类 framework summary 的统一 preamble 工厂。
 *
 * - `round`  —— Cr 整轮折叠，承载在 **assistant-role** UIMessage 内；
 *   第一人称回顾我自己之前的工作。disclaimer 用 "not a verbatim model utterance"
 *   告诉模型这不是它真的逐字说过的话，而是框架重建的浓缩。
 * - `rounds` —— Cs linear cutoff，承载在 **user-role** UIMessage 内；多轮整体摘要。
 * - `stage`  —— Cs stage summary，inline 在 **assistant.parts** 的 text part 内；
 *   单 stage 总结。
 */
export function frameworkSummaryPreamble(
  scope: { kind: "round" } | { kind: "rounds" } | { kind: "stage"; stageName: string },
): string {
  if (scope.kind === "round") {
    return `Framework-reconstructed summary of my earlier work in this round (${FRAMEWORK_MARKER_PHRASE} — not a verbatim model utterance):`;
  }
  const subject =
    scope.kind === "rounds" ? "earlier completed conversation rounds" : `completed stage "${scope.stageName}"`;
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
  return text.startsWith("<task_reminder>") && text.includes(FRAMEWORK_MARKER_PHRASE);
}
