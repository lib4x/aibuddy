/**
 * Token estimation utilities.
 *
 * Uses js-tiktoken (o200k_base) to approximate token counts on JSON-heavy
 * content. Falls back to chars/4 heuristic if tokenizer initialization fails.
 *
 * NOTE: 永远是估算，不是精确值——
 *   1. tokenizer 用的是 GPT-4o 的 o200k_base，项目跑 Claude（Anthropic 未公开
 *      自家 tokenizer），用 GPT 分词器近似 Claude
 *   2. tokenizer 初始化失败时回退 chars/4 启发式
 *   3. image / file part 用固定 IMAGE_TOKEN_ESTIMATE 兜底，不论真实尺寸
 *
 * 因此函数命名为 `estimateTokens` 而非 `countTokens`。
 */

import type { ModelMessage, UIMessage } from "ai";
import { getEncoding, type Tiktoken } from "js-tiktoken";

import type { ZapvolMessage, ZapvolMessagePart } from "@zapvol/common";

/** 懒加载 tokenizer，首次调用初始化后缓存。失败返回 null（caller 走 chars/4 回退）。*/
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
 * 多模态固定开销：image / file part 的 base64 / dataURL 直接 stringify
 * 会被 tokenize 为几千 tokens（取决于 base64 长度），但 Anthropic 实际计费
 * 固定 ~2000 tokens/image。预处理替换为占位符 + 加固定开销估算，避免严重高估。
 */
const IMAGE_TOKEN_ESTIMATE = 2000;

/** AI SDK ImagePart / FilePart 与 token 估算相关的子集 */
type BinaryPart = {
  type?: "image" | "file";
  mediaType?: string;
  media_type?: string;
  image?: unknown;
  data?: unknown;
  url?: unknown;
};

/**
 * 消息形态联合：三个都得列出，不能合并到 UIMessage。
 *
 * ZapvolMessage 用具体的 metadata 泛型（`UserMetadata` / `AssistantMetadata`），
 * 因 generic variance 不能 assign 给裸 `UIMessage`。compaction 流水线在三种形态
 * 间互转：入口 ZapvolMessage、中段 UIMessage（tier 处理）、底层 ModelMessage（LLM 调用）。
 */
type Message = ZapvolMessage | UIMessage | ModelMessage;
/** Part 形态联合：与 Message 同理，ZapvolMessagePart 与 UIMessage 默认 part 类型不互通。*/
type MessagePart = ZapvolMessagePart | UIMessage["parts"][number];

/**
 * `estimateTokens` 接受的输入。
 *
 * 主用例（消息形态，走 image / file binary 剥离 + 固定开销估算）：
 *   - 单条 message：ZapvolMessage / UIMessage / ModelMessage
 *   - message 数组（含 null/undefined 是 round-pair 折叠的常见 shape）
 *   - 单个 part
 *
 * 兜底（其他可 stringify 的输入）：
 *   - string：tokenize 文本
 *   - 任意 object（如工具 IO 包 { input, output }、ToolSet、测试中的 ad-hoc 字面量）—
 *     binary 剥离仍会扫一遍，无害；output 可能含 image part 是必要场景
 *   - 任意数组（mcpTools list 等）
 *
 * 比 `unknown` 严：裸 `unknown` 类型无法 assign，调用方必须先 narrow 到至少
 * 一个具名分支。
 */
export type TokenEstimateInput =
  | Message
  | readonly (Message | null | undefined)[]
  | MessagePart
  | string
  | { readonly [key: string]: unknown }
  | readonly unknown[];

/**
 * 检测一个值是否疑似含 image / file binary data（base64 / data URL / 大型字符串）。
 * 浅扫顶层字段；不递归（避免性能开销）。
 */
function looksLikeImagePart(part: unknown): part is BinaryPart {
  if (!part || typeof part !== "object") return false;
  const p = part as BinaryPart;
  if (p.type === "image" || p.type === "file") return true;
  const mt = p.mediaType ?? p.media_type;
  return typeof mt === "string" && mt.startsWith("image/");
}

/** 替换 image / file binary 字段为占位符，保留 metadata。返回值与输入同形（递归保形）。*/
function stripBinaryData<T>(value: T): T {
  if (Array.isArray(value)) return value.map(stripBinaryData) as T;
  if (value && typeof value === "object") {
    if (looksLikeImagePart(value)) {
      return { ...value, image: "[binary stripped]", data: "[binary stripped]", url: "[binary stripped]" } as T;
    }
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = stripBinaryData(v);
    return out as T;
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

/**
 * 估算输入数据的 token 数。
 *
 * 流程：
 *   1. 浅扫输入计 image / file part 数（string 直接跳过，没必要扫）
 *   2. 含 image 时先 `stripBinaryData` 替换 binary 字段为 placeholder
 *      —— 防止 base64 / dataURL 被 tokenize 成几千 token，与 Anthropic 实际计费不符
 *   3. JSON.stringify 后过 tokenizer（string 输入直接用，不二次序列化）
 *   4. 文本 token + `imageCount × IMAGE_TOKEN_ESTIMATE` 固定开销
 *
 * tokenizer 初始化失败时回退 `chars/4` 启发式（见文件头说明）。
 */
export function estimateTokens(data: TokenEstimateInput): number {
  const imageCount = typeof data === "string" ? 0 : countImageParts(data);
  const stripped = imageCount > 0 ? stripBinaryData(data) : data;

  const text = typeof stripped === "string" ? stripped : JSON.stringify(stripped);
  const enc = getEncoder();
  const textTokens = enc ? enc.encode(text).length : Math.ceil(text.length / 4);
  return textTokens + imageCount * IMAGE_TOKEN_ESTIMATE;
}
