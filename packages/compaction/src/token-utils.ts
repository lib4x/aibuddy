/**
 * Heuristic preflight token estimation by message/block type. It is calibrated by
 * `token-utils.real-data.test.ts`; provider usage is only available after these decisions.
 */

import type { ModelMessage, ToolSet, UIMessage } from "ai";

import type { AppMessage, AppMessagePart } from "@aibuddy/common";
import type { Logger } from "@aibuddy/logger";

/**
 * char→token 比率。叶子按字符类别分桶估算：CJK 远比拉丁稠密，JSON 比散文稠密。
 * 这三个值是主要校准旋钮——换 tokenizer / 修偏差只动这里。回归保护见 real-data 测试。
 */
const LATIN_CHARS_PER_TOKEN = 4;
const JSON_CHARS_PER_TOKEN = 2;
const CJK_CHARS_PER_TOKEN = 1.5;
const NON_ASCII_CHARS_PER_TOKEN = 1.5;

function isCjkCodePoint(c: number): boolean {
  return (
    (c >= 0x3000 && c <= 0x303f) || // CJK 标点
    (c >= 0x3040 && c <= 0x30ff) || // 平假名 + 片假名
    (c >= 0x3400 && c <= 0x4dbf) || // CJK 扩展 A
    (c >= 0x4e00 && c <= 0x9fff) || // CJK 统一表意
    (c >= 0xac00 && c <= 0xd7af) || // 谚文（韩文）
    (c >= 0xf900 && c <= 0xfaff) || // CJK 兼容表意
    (c >= 0xff00 && c <= 0xffef) || //   全角 / 半角
    (c >= 0x20000 && c <= 0x2fa1f) // CJK 扩展 B–F + 兼容补充
  );
}

/**
 * 裸字符串无法从结构判断是否 JSON（tool IO 走 object 分支会显式标 JSON，这里只兜
 * "直接传进来的 JSON 文本"，如配置文件）。廉价判断：trim 后首尾是 {} 或 []，不 parse。
 */
function looksLikeJson(s: string): boolean {
  const t = s.trim();
  if (t.length < 2) return false;
  const a = t[0];
  const b = t[t.length - 1];
  return (a === "{" && b === "}") || (a === "[" && b === "]");
}

/** Anthropic-calibrated defaults; unknown files deliberately use a conservative floor. */
const IMAGE_TOKEN_ESTIMATE = 2000;
const UNKNOWN_FILE_TOKEN_ESTIMATE = 8000;
const SERIALIZATION_FALLBACK_TOKENS = 500;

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
 * AppMessage 用具体的 metadata 泛型（`UserMetadata` / `AssistantMetadata`），
 * 因 generic variance 不能 assign 给裸 `UIMessage`。compaction 流水线在三种形态
 * 间互转：入口 AppMessage、中段 UIMessage（tier 处理）、底层 ModelMessage（LLM 调用）。
 */
type Message = AppMessage | UIMessage | ModelMessage;
/** Part 形态联合：与 Message 同理，AppMessagePart 与 UIMessage 默认 part 类型不互通。*/
type MessagePart = AppMessagePart | UIMessage["parts"][number];

/**
 * `estimateTokens` 接受的输入。
 *
 * 主用例（消息形态，走 per-block 分发）：
 *   - 单条 message：AppMessage / UIMessage / ModelMessage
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

function binaryPartKind(part: unknown): "image" | "file" | null {
  if (!part || typeof part !== "object") return null;
  const p = part as BinaryPart;
  if (p.type === "image") return "image";
  const mt = p.mediaType ?? p.media_type;
  if (typeof mt === "string" && mt.startsWith("image/")) return "image";
  return p.type === "file" ? "file" : null;
}

/** 替换 image / file binary 字段为占位符，保留 metadata。返回值与输入同形（递归保形）。*/
function stripBinaryData<T>(value: T, seen = new WeakSet<object>()): T {
  if (value && typeof value === "object") {
    if (seen.has(value)) return "[circular]" as T;
    seen.add(value);
  }
  if (Array.isArray(value)) return value.map((item) => stripBinaryData(item, seen)) as T;
  if (value && typeof value === "object") {
    if (binaryPartKind(value)) {
      return { ...value, image: "[binary stripped]", data: "[binary stripped]", url: "[binary stripped]" } as T;
    }
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = stripBinaryData(v, seen);
    return out as T;
  }
  return value;
}

function estimateEmbeddedBinaryTokens(value: unknown, seen = new WeakSet<object>()): number {
  if (value && typeof value === "object") {
    if (seen.has(value)) return 0;
    seen.add(value);
  }
  if (Array.isArray(value))
    return value.reduce<number>((sum, item) => sum + estimateEmbeddedBinaryTokens(item, seen), 0);
  if (value && typeof value === "object") {
    const kind = binaryPartKind(value);
    if (kind === "image") return IMAGE_TOKEN_ESTIMATE;
    if (kind === "file") return estimateFileTokens(value as Record<string, unknown>);
    return Object.values(value).reduce<number>((sum, item) => sum + estimateEmbeddedBinaryTokens(item, seen), 0);
  }
  return 0;
}

/**
 * 文本 tokenize —— CJK 感知的 char 启发式，O(n) 线性，空串返回 0。
 *
 * 单趟扫描分出 CJK / 非 CJK 两桶：CJK 始终按 CJK_CHARS_PER_TOKEN（稠密），非 CJK 按
 * `isJson ? JSON : LATIN`。`isJson` 只影响非 CJK 桶——JSON 里的中文值仍按 CJK 计。
 * ceiling 取整，短串不被算成 0。
 */
function tokenizeText(s: string, isJson: boolean): number {
  if (!s) return 0;
  let cjk = 0;
  let ascii = 0;
  let nonAscii = 0;
  for (const char of s) {
    const codePoint = char.codePointAt(0) ?? 0;
    if (isCjkCodePoint(codePoint)) cjk++;
    else if (codePoint <= 0x7f) ascii++;
    else nonAscii++;
  }
  const asciiPerToken = isJson ? JSON_CHARS_PER_TOKEN : LATIN_CHARS_PER_TOKEN;
  return Math.ceil(cjk / CJK_CHARS_PER_TOKEN + nonAscii / NON_ASCII_CHARS_PER_TOKEN + ascii / asciiPerToken);
}

/** 估算一个值 JSON 序列化后的 token 数（tool input / json output / 兜底 stringify 共用）。*/
function tokenizeJson(value: unknown): number {
  try {
    const seen = new WeakSet<object>();
    const json = JSON.stringify(value, (_key, current: unknown) => {
      if (typeof current === "bigint") return current.toString();
      if (current && typeof current === "object") {
        if (seen.has(current)) return "[circular]";
        seen.add(current);
      }
      return current;
    });
    return json === undefined ? 0 : tokenizeText(json, true);
  } catch {
    return SERIALIZATION_FALLBACK_TOKENS;
  }
}

function estimateFileTokens(part: Record<string, unknown>): number {
  const data = part.data;
  if (typeof data === "string") return Math.max(UNKNOWN_FILE_TOKEN_ESTIMATE, Math.ceil(data.length / 4));
  if (data instanceof Uint8Array) return Math.max(UNKNOWN_FILE_TOKEN_ESTIMATE, Math.ceil(data.byteLength / 3));
  return UNKNOWN_FILE_TOKEN_ESTIMATE;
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

  if (typeof data === "string") return tokenizeText(data, looksLikeJson(data));

  if (!data || typeof data !== "object") return 0;

  const obj = data as Record<string, unknown>;

  if (typeof obj.role === "string") {
    return estimateMessageTokens(obj);
  }

  if (typeof obj.type === "string") {
    return estimateBlockTokens(obj);
  }

  // Message/part branches already account for binary blocks directly.
  const binaryTokens = estimateEmbeddedBinaryTokens(obj);
  const stripped = binaryTokens > 0 ? stripBinaryData(obj) : obj;
  return tokenizeJson(stripped) + binaryTokens;
}

/**
 * 估算单条 message 的 token 数。覆盖三种形态:
 *   - ModelMessage: content 是 string 或 part array
 *   - UIMessage / AppMessage: parts array
 *
 * Message-level providerOptions / metadata 字段不计入(LLM 实际不发这些)。
 */
function estimateMessageTokens(msg: Record<string, unknown>): number {
  const content = msg.content;
  if (typeof content === "string") return MESSAGE_FRAMING_TOKENS + tokenizeText(content, false);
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
  const binaryKind = binaryPartKind(b);
  if (binaryKind === "image") return IMAGE_TOKEN_ESTIMATE;
  if (binaryKind === "file") return estimateFileTokens(b);

  if (type === "text" || type === "reasoning") {
    return TEXT_BLOCK_FRAMING_TOKENS + tokenizeText(typeof b.text === "string" ? b.text : "", false);
  }

  // ModelMessage tool-call
  if (type === "tool-call") {
    const toolName = typeof b.toolName === "string" ? b.toolName : "";
    return TOOL_USE_FRAMING_TOKENS + tokenizeText(toolName, false) + tokenizeJson(b.input ?? null);
  }

  // ModelMessage tool-result
  if (type === "tool-result") {
    return TOOL_RESULT_FRAMING_TOKENS + estimateOutputTokens(b.output);
  }

  // Completed UI tool parts become a tool-use block followed by a tool-result block.
  if (typeof type === "string" && (type.startsWith("tool-") || type === "dynamic-tool")) {
    let sum = TOOL_USE_FRAMING_TOKENS;
    const toolName = typeof b.toolName === "string" ? b.toolName : type.startsWith("tool-") ? type.slice(5) : "";
    if (toolName) sum += tokenizeText(toolName, false);
    if (b.input !== undefined) sum += tokenizeJson(b.input);
    const hasResult = b.state === "output-available" || b.state === "output-error" || b.state === "output-denied";
    if (hasResult) {
      sum += TOOL_RESULT_FRAMING_TOKENS;
      if (b.output !== undefined) sum += estimateOutputTokens(b.output);
      if (typeof b.errorText === "string") sum += tokenizeText(b.errorText, false);
    }
    return sum;
  }

  // Meta parts contribute zero to model input
  if (type === "step-start" || type === "step-end") return 0;

  // Custom / unknown — strip binary + stringify
  const stripped = stripBinaryData(b);
  return tokenizeJson(stripped);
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
  if (typeof output === "string") return tokenizeText(output, looksLikeJson(output));
  if (typeof output !== "object") return tokenizeText(String(output), false);

  const o = output as Record<string, unknown>;
  const type = o.type;

  if (type === "text" || type === "error-text") {
    return tokenizeText(typeof o.value === "string" ? o.value : "", false);
  }
  if (type === "json" || type === "error-json") {
    return tokenizeJson(o.value ?? null);
  }
  if (type === "execution-denied") {
    return tokenizeText(typeof o.reason === "string" ? o.reason : "", false);
  }
  if (type === "content" && Array.isArray(o.value)) {
    let sum = 0;
    for (const part of o.value) {
      if (!part || typeof part !== "object") continue;
      const p = part as Record<string, unknown>;
      const pt = p.type;
      if (pt === "text") {
        sum += tokenizeText(typeof p.text === "string" ? p.text : "", false);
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
        sum += tokenizeJson(p);
      }
    }
    return sum;
  }

  // Unknown output shape — preserve safety with stripBinaryData
  const stripped = stripBinaryData(o);
  return tokenizeJson(stripped);
}

// ============================================================================
// Tools-mode wire-format overhead 估算
// ============================================================================

/**
 * Per-tool / tools-mode wire-format overhead 估算常量。
 *
 * Anthropic 在 `tools[]` 非空时,会注入一段固定的 "tool-use preamble" 到 system 段
 * (告诉模型 tool calling 的协议),且每个 tool schema 用比 raw JSON 远更冗长的格式
 * (含 type / properties / required / description 多重 wrapper)。实测靠 count_tokens
 * 反推:
 *   - TOOLS_MODE_BASE_OVERHEAD: tools 数组非空时的一次性 preamble
 *   - TOOL_WIRE_FRAMING_TOKENS: 每个 tool 信封(name 之外的字段 wrapper)
 *   - TOOL_SCHEMA_WIRE_MULTIPLIER: jsonSchema 真实占位是 JSON.stringify 的倍数
 *
 * 回归保护见 `__tests__/token-utils.real-data.test.ts`。
 */
export const TOOLS_MODE_BASE_OVERHEAD = 200;
export const TOOL_WIRE_FRAMING_TOKENS = 50;
export const TOOL_SCHEMA_WIRE_MULTIPLIER = 2.0;

/** Tool schema 取不到 jsonSchema 时的兜底 token 数(保守偏高,避免 W_eff 高估)。*/
export const TOOL_SCHEMA_FALLBACK_TOKENS = 500;

/**
 * 估算 ToolSet 序列化后真实占用的 token 数 —— 给 `computeBudget` 用,准确算 W_eff。
 *
 * 走 AI SDK `Schema<T>.jsonSchema`(真实 wire-format JSON Schema)而不是 `JSON.stringify(tool)`
 * (后者丢 execute fn + 序列化 Zod 实例的不透明 `_def` 结构,与 wire format 偏差几十 K)。
 *
 * `Schema.jsonSchema` 可能是 `JSONSchema7 | PromiseLike<JSONSchema7>`(lazy schemas),
 * 一律 await。任一工具 schema 解析失败走兜底,不阻断整体估算。
 */
export async function estimateToolsTokens(tools: ToolSet, log: Logger): Promise<number> {
  const entries = Object.entries(tools);
  if (entries.length === 0) return 0;
  // 非空 tools[] 触发 Anthropic 注入 tool-use preamble,一次性开销
  let total = TOOLS_MODE_BASE_OVERHEAD;
  for (const [name, tool] of entries) {
    total += estimateTokens(name) + TOOL_WIRE_FRAMING_TOKENS;
    const description = (tool as { description?: unknown }).description;
    if (typeof description === "string") {
      total += estimateTokens(description);
    }
    try {
      const schemaWrapper = (tool as { inputSchema?: { jsonSchema?: unknown | PromiseLike<unknown> } }).inputSchema;
      const jsonSchema = await schemaWrapper?.jsonSchema;
      if (jsonSchema !== undefined && jsonSchema !== null) {
        total += Math.ceil(estimateTokens(JSON.stringify(jsonSchema)) * TOOL_SCHEMA_WIRE_MULTIPLIER);
      } else {
        total += TOOL_SCHEMA_FALLBACK_TOKENS;
      }
    } catch (err) {
      log.warn("compaction.tool_schema_tokenize_failed", { toolName: name, err });
      total += TOOL_SCHEMA_FALLBACK_TOKENS;
    }
  }
  return total;
}
