/**
 * Token estimation utilities.
 *
 * 设计哲学（参考 Claude Code services/tokenEstimation.ts，per-block 分发）：
 *
 *   - 入口 `estimateTokens(data)` 是 polymorphic dispatcher：
 *     数组 → 递归相加；string → tokenize；message-shaped → estimateMessageTokens；
 *     part-shaped → estimateBlockTokens；ad-hoc object → stripBinary + stringify 兜底
 *   - block 级估算按 type 分发（text / image / file / tool-call / tool-result / reasoning），
 *     避免整体 JSON.stringify 一坨大括号高估 tool-call、低估文本
 *   - image / file part 固定 IMAGE_TOKEN_ESTIMATE，跟 Anthropic 实际计费对齐
 *
 * NOTE: 永远是估算，不是精确值——
 *   1. tokenizer 用 GPT-4o 的 o200k_base，项目跑 Claude（Anthropic 未公开自家 tokenizer），
 *      跨模型分词存在系统性偏差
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

/**
 * Wire framing 常量 —— Anthropic API 对每条 message / 每个 content block 都有
 * 固定 envelope 开销(role marker / type wrapper / boundary)。raw text tokenize
 * 算不到这部分,实测靠 count_tokens 反推:
 *
 *   - MESSAGE_FRAMING_TOKENS: 每条 message 的 role 前缀 + content 边界
 *   - TEXT_BLOCK_FRAMING_TOKENS: 每个 text / reasoning block 的 type wrapper
 *   - TOOL_USE_FRAMING_TOKENS: tool_use block 的 id/name/input 三字段 wrapper
 *   - TOOL_RESULT_FRAMING_TOKENS: tool_result block 的 tool_use_id + content wrapper
 *
 * 这些常量是经验值,跟模型版本可能漂移。回归保护见 `__tests__/token-utils.real-data.test.ts`。
 */
const MESSAGE_FRAMING_TOKENS = 4;
const TEXT_BLOCK_FRAMING_TOKENS = 5;
const TOOL_USE_FRAMING_TOKENS = 30;
const TOOL_RESULT_FRAMING_TOKENS = 25;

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
 * 主用例（消息形态，走 per-block 分发）：
 *   - 单条 message：ZapvolMessage / UIMessage / ModelMessage
 *   - message 数组（含 null/undefined 是 turn-pair 替换的常见 shape）
 *   - 单个 part
 *
 * 兜底（其他可 stringify 的输入）：
 *   - string：tokenize 文本
 *   - 任意 object（如工具 IO 包 { input, output }、ToolSet、测试中的 ad-hoc 字面量）—
 *     binary 剥离 + stringify + tokenize（兼容旧行为）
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

/** 浅扫数据中含多少 image / file part（用于 ad-hoc object 兜底分支的固定开销估算） */
function countImageParts(value: unknown): number {
  if (Array.isArray(value)) return value.reduce<number>((acc, v) => acc + countImageParts(v), 0);
  if (value && typeof value === "object") {
    if (looksLikeImagePart(value)) return 1;
    return Object.values(value).reduce<number>((acc, v) => acc + countImageParts(v), 0);
  }
  return 0;
}

/** 纯文本 tokenize：encoder ok 用真分词，否则 chars/4 启发式。空串返回 0。*/
function tokenizeText(s: string): number {
  if (!s) return 0;
  const enc = getEncoder();
  return enc ? enc.encode(s).length : Math.ceil(s.length / 4);
}

/**
 * 估算输入数据的 token 数（polymorphic dispatcher）。
 *
 * 分发顺序（影响精度，**不能随意调换**）：
 *   1. 数组 → 递归相加（过滤 null/undefined）
 *   2. string → tokenize 文本
 *   3. message-shaped（有 `role` 字段）→ estimateMessageTokens
 *   4. part-shaped（有 `type` 字段）→ estimateBlockTokens
 *   5. ad-hoc object → stripBinary + stringify + tokenize（兼容旧行为，跑工具 IO 包等）
 */
export function estimateTokens(data: TokenEstimateInput): number {
  if (Array.isArray(data)) {
    let sum = 0;
    for (const item of data) {
      if (item == null) continue;
      sum += estimateTokens(item as TokenEstimateInput);
    }
    return sum;
  }

  if (typeof data === "string") return tokenizeText(data);

  if (!data || typeof data !== "object") return 0;

  const obj = data as Record<string, unknown>;

  if (typeof obj.role === "string") {
    return estimateMessageTokens(obj);
  }

  if (typeof obj.type === "string") {
    return estimateBlockTokens(obj);
  }

  // Ad-hoc object 兜底：保留旧行为（用于 { input, output } 工具 IO 包、ToolSet 等）。
  // countImageParts 仅在此分支递归扫,因为 message-shaped / part-shaped 已经在 dispatch
  // 阶段被 per-block 路径精确处理,不需要二次扫。
  const imageCount = countImageParts(obj);
  const stripped = imageCount > 0 ? stripBinaryData(obj) : obj;
  return tokenizeText(JSON.stringify(stripped)) + imageCount * IMAGE_TOKEN_ESTIMATE;
}

/**
 * 估算单条 message 的 token 数。覆盖三种形态:
 *   - ModelMessage: content 是 string 或 part array
 *   - UIMessage / ZapvolMessage: parts array
 *
 * Message-level providerOptions / metadata 字段不计入(LLM 实际不发这些)。
 */
function estimateMessageTokens(msg: Record<string, unknown>): number {
  const content = msg.content;
  if (typeof content === "string") return MESSAGE_FRAMING_TOKENS + tokenizeText(content);
  if (Array.isArray(content)) {
    let sum = MESSAGE_FRAMING_TOKENS;
    for (const part of content) sum += estimateBlockTokens(part);
    return sum;
  }
  const parts = msg.parts;
  if (Array.isArray(parts)) {
    let sum = MESSAGE_FRAMING_TOKENS;
    for (const part of parts) sum += estimateBlockTokens(part);
    return sum;
  }
  // 空 message(无 content / 无 parts)—— 不计 framing,这种 message 不会真上 wire
  return 0;
}

/**
 * 估算单个 block / part 的 token 数。按 type 分发,覆盖:
 *
 * ModelMessage parts:
 *   - text / reasoning: tokenize block.text
 *   - image / file: IMAGE_TOKEN_ESTIMATE 固定
 *   - tool-call: tokenize(toolName) + tokenize(JSON.stringify(input))
 *   - tool-result: 递归 estimateOutputTokens(block.output)
 *
 * UIMessage parts:
 *   - text / reasoning: 同上
 *   - file: IMAGE_TOKEN_ESTIMATE
 *   - tool-{toolName} / dynamic-tool: tokenize(toolName/input/errorText) + estimateOutputTokens(output)
 *   - step-start / step-end: 0(meta-only,不进模型)
 *
 * 自定义 / 未知 type: stripBinary + stringify 兜底。
 */
function estimateBlockTokens(block: unknown): number {
  if (!block || typeof block !== "object") return 0;
  const b = block as Record<string, unknown>;
  const type = b.type;

  // 优先 image / file 识别(type-based 或 mediaType-based)
  // IMAGE_TOKEN_ESTIMATE = 2000 已经覆盖 envelope,不再加 block framing
  if (looksLikeImagePart(b)) return IMAGE_TOKEN_ESTIMATE;

  if (type === "text" || type === "reasoning") {
    return TEXT_BLOCK_FRAMING_TOKENS + tokenizeText(typeof b.text === "string" ? b.text : "");
  }

  // ModelMessage tool-call
  if (type === "tool-call") {
    const toolName = typeof b.toolName === "string" ? b.toolName : "";
    return TOOL_USE_FRAMING_TOKENS + tokenizeText(toolName) + tokenizeText(JSON.stringify(b.input ?? null));
  }

  // ModelMessage tool-result
  if (type === "tool-result") {
    return TOOL_RESULT_FRAMING_TOKENS + estimateOutputTokens(b.output);
  }

  // UIMessage tool-* parts (e.g. "tool-read_file") + "dynamic-tool"
  // UI tool part 在 wire 层会被 AI SDK 拆成 tool_use(assistant)+ tool_result(user)
  // 两个 block,所以加两段 framing
  if (typeof type === "string" && (type.startsWith("tool-") || type === "dynamic-tool")) {
    let sum = TOOL_USE_FRAMING_TOKENS + TOOL_RESULT_FRAMING_TOKENS;
    if (typeof b.toolName === "string") sum += tokenizeText(b.toolName);
    if (b.input !== undefined) sum += tokenizeText(JSON.stringify(b.input));
    if (b.output !== undefined) sum += estimateOutputTokens(b.output);
    if (typeof b.errorText === "string") sum += tokenizeText(b.errorText);
    return sum;
  }

  // Meta parts contribute zero to model input
  if (type === "step-start" || type === "step-end") return 0;

  // Custom / unknown — strip binary + stringify
  const stripped = stripBinaryData(b);
  return tokenizeText(JSON.stringify(stripped));
}

/**
 * 估算 ToolResultPart.output 的 token 数。
 *
 * ToolResultOutput 是 discriminated union(参考 AI SDK content-part.ts):
 *   - text / error-text: 取 value 字符串
 *   - json / error-json: stringify value
 *   - execution-denied: 取 reason 字符串
 *   - content: 数组,逐 part 估算(text / media / image-* / file-*)
 *
 * 字符串直接 tokenize(兼容旧 AI SDK 路径 / 简化 caller)。
 */
function estimateOutputTokens(output: unknown): number {
  if (output == null) return 0;
  if (typeof output === "string") return tokenizeText(output);
  if (typeof output !== "object") return tokenizeText(String(output));

  const o = output as Record<string, unknown>;
  const type = o.type;

  if (type === "text" || type === "error-text") {
    return tokenizeText(typeof o.value === "string" ? o.value : "");
  }
  if (type === "json" || type === "error-json") {
    return tokenizeText(JSON.stringify(o.value ?? null));
  }
  if (type === "execution-denied") {
    return tokenizeText(typeof o.reason === "string" ? o.reason : "");
  }
  if (type === "content" && Array.isArray(o.value)) {
    let sum = 0;
    for (const part of o.value) {
      if (!part || typeof part !== "object") continue;
      const p = part as Record<string, unknown>;
      const pt = p.type;
      if (pt === "text") {
        sum += tokenizeText(typeof p.text === "string" ? p.text : "");
      } else if (
        pt === "media" ||
        pt === "image-data" ||
        pt === "image-url" ||
        pt === "image-file-id" ||
        pt === "file-data" ||
        pt === "file-url" ||
        pt === "file-id"
      ) {
        sum += IMAGE_TOKEN_ESTIMATE;
      } else {
        sum += tokenizeText(JSON.stringify(p));
      }
    }
    return sum;
  }

  // Unknown output shape — preserve safety with stripBinaryData
  const stripped = stripBinaryData(o);
  return tokenizeText(JSON.stringify(stripped));
}
