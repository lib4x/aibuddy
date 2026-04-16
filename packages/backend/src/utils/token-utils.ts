/**
 * Token estimation utilities.
 *
 * Uses js-tiktoken (o200k_base) for accurate token counting on JSON-heavy content.
 * Falls back to chars/4 heuristic if tokenizer initialization fails.
 */

import { getEncoding, type Tiktoken } from "js-tiktoken";

/** Lazy-initialized tokenizer — loaded once on first use, then cached */
let encoder: Tiktoken | null = null;

function getEncoder(): Tiktoken | null {
  if (encoder) return encoder;
  try {
    encoder = getEncoding("o200k_base");
    return encoder;
  } catch {
    return null;
  }
}

/**
 * Token 估算：优先使用 js-tiktoken (o200k_base)，失败时回退到 chars/4 启发式。
 *
 * js-tiktoken 对 JSON 结构（大量 `{`, `"`, `:` 等符号各占 1 token）的计数
 * 比 chars/4 精确 40-60%，直接影响 compaction 和 tool search 的阈值判断。
 */
export function estimateTokens(data: unknown): number {
  const text = typeof data === "string" ? data : JSON.stringify(data);
  const enc = getEncoder();
  if (enc) return enc.encode(text).length;
  return Math.ceil(text.length / 4);
}
