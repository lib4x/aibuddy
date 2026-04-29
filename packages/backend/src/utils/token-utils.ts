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
 *
 * **多模态处理**（PR 9 修复 Bug A）：image / file part 的 base64 / dataURL
 * 直接 stringify 会被 tokenize 为几千 tokens（尺寸取决于 base64 长度），但
 * Anthropic 实际计费固定 ~2000 tokens/image 不论原始字节大小。预处理替换为
 * 占位符 + 加固定开销估算，避免 budget 估算严重高估、导致过早触发压缩。
 */
const IMAGE_TOKEN_ESTIMATE = 2000;

/**
 * 检测一个值是否疑似含 image / file binary data（base64 / data URL / 大型字符串）。
 * 浅扫顶层字段；不递归（避免性能开销）。
 */
function looksLikeImagePart(part: unknown): boolean {
  if (!part || typeof part !== "object") return false;
  const p = part as Record<string, unknown>;
  // AI SDK 的 ImagePart / FilePart：type === "image" / "file"
  if (p.type === "image" || p.type === "file") return true;
  // mediaType / media_type with image/*
  const mt = (p.mediaType ?? p.media_type) as string | undefined;
  if (typeof mt === "string" && mt.startsWith("image/")) return true;
  return false;
}

/** 替换 image / file binary 字段为占位符，保留 metadata */
function stripBinaryData(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripBinaryData);
  if (value && typeof value === "object") {
    if (looksLikeImagePart(value)) {
      // 保留 metadata（type, mediaType, filename）但替换 binary 字段
      return { ...value, image: "[binary stripped]", data: "[binary stripped]", url: "[binary stripped]" };
    }
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = stripBinaryData(v);
    return out;
  }
  return value;
}

/** 浅扫数据中含多少 image / file part（用于固定开销估算） */
function countImageParts(value: unknown): number {
  if (Array.isArray(value)) return value.reduce<number>((acc, v) => acc + countImageParts(v), 0);
  if (value && typeof value === "object") {
    if (looksLikeImagePart(value)) return 1;
    return Object.values(value).reduce<number>((acc, v) => acc + countImageParts(v), 0);
  }
  return 0;
}

export function countTokens(data: unknown): number {
  // 多模态预处理：image / file part 替换 binary，加固定开销
  const imageCount = typeof data === "string" ? 0 : countImageParts(data);
  const stripped = imageCount > 0 ? stripBinaryData(data) : data;

  const text = typeof stripped === "string" ? stripped : JSON.stringify(stripped);
  const enc = getEncoder();
  const textTokens = enc ? enc.encode(text).length : Math.ceil(text.length / 4);
  return textTokens + imageCount * IMAGE_TOKEN_ESTIMATE;
}
