/** 文本截断 / JSON 序列化基础原语 */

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
 * 将 unknown 值序列化为字符串（已经是 string 则直接返回；不可序列化 —— 循环引用 /
 * BigInt 等 —— 回退占位符而非抛出）。compaction 各处的"序列化未知值"统一走这里,
 * 避免 transcript / tool-compactor 各自维护一份 try/catch 副本而行为漂移。
 */
export function stringifyValue(value: unknown): string {
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value);
  } catch {
    return "[unserializable]";
  }
}
