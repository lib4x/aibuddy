/** 【表示 representation · util】文本截断 / JSON 序列化 / summary 块抽取 —— compaction 各处共用的字符串原语 */

/** 首尾截断：保留 headChars 前缀和 tailChars 后缀，中间用省略提示替换 */
export function truncateString(s: string, headChars: number, tailChars: number): string {
  const total = headChars + tailChars;
  if (s.length <= total) return s;
  const omitted = s.length - total;
  return `${s.slice(0, headChars)}\n...[${omitted} chars truncated]...\n${s.slice(-tailChars)}`;
}

/** 将 `s` 前缀截断到 `max` 字符并标注截断量。供 per-part fold 输入使用。 */
export function cap(s: string, max: number): string {
  return s.length <= max ? s : `${s.slice(0, max)}…[truncated ${s.length - max} chars]`;
}

/**
 * 将 unknown 值序列化为字符串（已经是 string 则直接返回；不可序列化 —— 循环引用 /
 * BigInt 等 —— 回退占位符而非抛出）。compaction 各处的"序列化未知值"统一走这里,
 * 避免各调用点各自维护一份 try/catch 副本而行为漂移。
 */
export function stringifyValue(value: unknown): string {
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value);
  } catch {
    return "[unserializable]";
  }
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
