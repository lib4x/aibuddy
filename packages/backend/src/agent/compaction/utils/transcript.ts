/**
 * Summarize 文本 utils —— 供 summarizer 用:(a) 前缀截断工具 `cap`(约束喂给 summary LLM 的输入),
 * (b) 从模型的 `<analysis>`/`<summary>` 响应里抽出 `<summary>` 块。
 */

/** 将 `s` 前缀截断到 `max` 字符并标注截断量。供 per-part summarizer 输入使用。 */
export function cap(s: string, max: number): string {
  return s.length <= max ? s : `${s.slice(0, max)}…[truncated ${s.length - max} chars]`;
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
