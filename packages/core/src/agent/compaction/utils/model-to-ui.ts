/**
 * 【表示 representation · util】ModelMessage[] → UIMessage[] 反向转换
 *
 * AI SDK 提供 convertToModelMessages（UIMessage → ModelMessage），
 * 本模块实现其反向操作：将 ModelMessage[] 还原为 UIMessage[]。
 *
 * 用于 compaction 流程中需要在 UI 层面操作消息（如工具截断）后再转回 ModelMessage 的场景。
 */

import {
  convertDataContentToBase64String,
  generateId,
  type AssistantContent,
  type FilePart,
  type ModelMessage,
  type ToolCallPart,
  type ToolResultPart,
  type UIMessage,
  type UserContent,
} from "ai";

import { getLogger } from "../../../logger";

const log = getLogger("model-to-ui");

/** 从 UIMessage 推导通用 part 类型（UIMessagePart 需要显式泛型参数） */
type MessagePart = UIMessage["parts"][number];

// AI SDK 未导出 ToolResultOutput，从 ToolResultPart 推导
type ToolResultOutput = ToolResultPart["output"];

// ============================================================================
// 内部类型
// ============================================================================

/** tool-result 解析后的数据 */
type ToolResultData =
  | { state: "output-available"; output: unknown }
  | { state: "output-error"; errorText: string }
  | { state: "output-denied"; reason?: string };

/** tool-approval-response 解析后的数据 */
type ApprovalData = { id: string; approved: boolean; reason?: string };

// ============================================================================
// 穷尽性助手 —— 判别联合的 switch 由编译器强制全覆盖
//
// 运行时只能靠 tag 字段（role / type）区分联合成员，故一律 switch(x.tag)。default 处 `x` 已被前面的 case
// 收窄为 never；SDK 新增变体会流到 default 使 `x` 不再是 never → 编译失败，把"静默丢结果"变成编译期红线。
// ============================================================================

/** 穷尽闸门（抛错版）—— 用于自有闭合联合（如 `ToolResultData`）：到达即本文件有 bug。外部易变联合改用下者。 */
function assertNever(x: never): never {
  throw new Error(`unhandled variant: ${JSON.stringify(x)}`);
}

/**
 * 穷尽闸门（韧性版）—— 用于 SDK 会演进的外部联合（`part.type` / `output.type` / file `data` / `role`）。
 * 运行期仅 warn，由调用方兜底，不中断压缩（既定姿态是降级而非崩溃）。
 */
function warnUnhandledVariant(event: string, x: never): void {
  const tag = x as { type?: string; role?: string };
  log.warn(event, { variant: tag.type ?? tag.role });
}

// ============================================================================
// 公开 API
// ============================================================================

/** ModelMessage[] → UIMessage[]，`convertToModelMessages` 的反向操作。 */
export function toUIMessages(messages: ModelMessage[]): UIMessage[] {
  const { resultIndex, approvalIndex } = buildToolIndexes(messages);
  const uiMessages: UIMessage[] = [];

  let i = 0;
  while (i < messages.length) {
    const msg = messages[i];

    switch (msg.role) {
      case "user":
        uiMessages.push({
          id: generateId(),
          role: "user",
          parts: toUserParts(msg.content),
        });
        i++;
        break;

      case "assistant": {
        const allParts: MessagePart[] = [];

        while (i < messages.length && (messages[i].role === "assistant" || messages[i].role === "tool")) {
          const current = messages[i];
          if (current.role === "assistant") {
            if (allParts.length > 0) {
              allParts.push({ type: "step-start" } as MessagePart);
            }
            allParts.push(...toAssistantParts(current.content, resultIndex, approvalIndex));
          }
          i++;
        }

        // 整个 assistant run 无可见 part（如只含已被 buildToolIndexes 消化的 providerExecuted result）→ 不产
        // 空消息：省一次 generateId + 一条 convertToModelMessages 回投影时本就会丢弃的空 assistant 消息。
        if (allParts.length > 0) {
          uiMessages.push({ id: generateId(), role: "assistant", parts: allParts });
        }
        break;
      }

      case "system":
        // system 不进模型消息路径（system prompt 单独传给 generateText）；丢弃。
        i++;
        break;

      case "tool":
        // 游离 tool 消息（无前驱 assistant）—— 其 result 已在 buildToolIndexes 索引；此处仅跳过。
        i++;
        break;

      default:
        // role 联合被上面 4 支穷尽 → msg 在此为 never；SDK 加新 role 时此处编译失败，强制补 case。
        warnUnhandledVariant("model_message_role_unhandled", msg);
        i++;
        break;
    }
  }

  return uiMessages;
}

// ============================================================================
// 索引构建
// ============================================================================

/**
 * 一次遍历构建 tool-result 索引和 approval 索引。
 *
 * tool-result 来源（按 toolCallId 索引）：
 *   1. role:"tool" 的独立 ModelMessage
 *   2. role:"assistant" 中 providerExecuted 工具直接包含的 tool-result
 *
 * approval 来源（需要两步关联）：
 *   1. assistant content 中的 tool-approval-request：{ approvalId, toolCallId }
 *   2. tool content 中的 tool-approval-response：{ approvalId, approved, reason }
 *   通过 approvalId 关联两者，最终按 toolCallId 索引。
 */
function buildToolIndexes(messages: ModelMessage[]): {
  resultIndex: Map<string, ToolResultData>;
  approvalIndex: Map<string, ApprovalData>;
} {
  const resultIndex = new Map<string, ToolResultData>();
  const approvalIndex = new Map<string, ApprovalData>();
  const approvalIdToToolCallId = new Map<string, string>();

  for (const msg of messages) {
    if (msg.role === "assistant" && Array.isArray(msg.content)) {
      for (const part of msg.content) {
        if (part.type === "tool-result") {
          resultIndex.set(part.toolCallId, toToolResultData(part.output));
        } else if (part.type === "tool-approval-request") {
          approvalIdToToolCallId.set(part.approvalId, part.toolCallId);
        }
      }
    } else if (msg.role === "tool") {
      for (const part of msg.content) {
        if (part.type === "tool-result") {
          resultIndex.set(part.toolCallId, toToolResultData(part.output));
        } else if (part.type === "tool-approval-response") {
          const toolCallId = approvalIdToToolCallId.get(part.approvalId);
          if (toolCallId) {
            approvalIndex.set(toolCallId, { id: part.approvalId, approved: part.approved, reason: part.reason });
          }
        }
      }
    }
  }

  return { resultIndex, approvalIndex };
}

/**
 * tool-result 的 `output` 联合（6 变体）→ 内部 `ToolResultData`。逐支 return 让 TS 校验每支类型；default 兜底为
 * 结果（而非丢弃）—— 丢结果会让工具 part 退回 `input-available`，回投影时 tool-call 无配对 result → 孤儿
 * tool_use → provider 拒。
 */
function toToolResultData(output: ToolResultOutput): ToolResultData {
  switch (output.type) {
    case "text":
      // text 输出多为工具序列化后的 JSON；尝试还原结构化值，失败则保留原始字符串。
      try {
        return { state: "output-available", output: JSON.parse(output.value) };
      } catch {
        return { state: "output-available", output: output.value };
      }
    case "json":
    case "content":
      // json = 结构化值；content = 多模态块数组（[{type:"text"},{type:"file"}]），原样透传给 UI part。
      return { state: "output-available", output: output.value };
    case "error-text":
      return { state: "output-error", errorText: output.value };
    case "error-json":
      return { state: "output-error", errorText: JSON.stringify(output.value) };
    case "execution-denied":
      return { state: "output-denied", reason: output.reason };
    default:
      // 未知变体 fail-safe 成 output-error（而非 output-available:null）：未知输出更可能是错误而非空成功，
      // 把失败当"工具返回空"喂给模型会让它基于假前提继续。仍是可配对的结果（非孤儿），只是保守标错。
      warnUnhandledVariant("tool_result_output_variant_unhandled", output);
      return { state: "output-error", errorText: "unhandled tool output variant" };
  }
}

/**
 * 字符串形态的 file data → 合法 URL。SDK 契约里裸 `string` 是 base64 字节（非 URL），直接当 url 会让回投影
 * `new URL("iVBOR…")` 崩。故 `data:`/`http(s):`/`blob:` 原样返回，否则按 base64 包成 `data:` URL。
 */
function stringDataToUrl(s: string, mediaType: string): string {
  return /^(data|https?|blob):/i.test(s) ? s : `data:${mediaType};base64,${s}`;
}

/**
 * 模型 file/image 的 `data`（base64/data-url 字符串 · `URL` · 原始字节 · provider 引用 · tagged `FileData`）→ UI
 * FileUIPart 的 `url`。取不出返回 `null`，调用方丢 part + warn —— 绝不返回 `""`（回投影 `new URL("")` 会崩）。
 */
function fileDataToUrl(data: FilePart["data"], mediaType: string): string | null {
  if (typeof data === "string") return stringDataToUrl(data, mediaType);
  if (data instanceof URL) return data.href;
  if (data instanceof Uint8Array || data instanceof ArrayBuffer) {
    return `data:${mediaType};base64,${convertDataContentToBase64String(data)}`; // Buffer 是 Uint8Array 子类，已覆盖
  }
  // 余下是 tagged FileData 或 ProviderReference。后者被 @ai-sdk/provider 定为 `type?: never`，故非字符串 type
  // 即 provider 引用 —— 无法物化成 url。据此收窄，无需引入未声明的 provider-utils 依赖。
  if (typeof data.type !== "string") return null;
  switch (data.type) {
    case "url":
      // FileDataUrl.url 恒为 URL；String() 统一取 href，也兜住 SDK 若给字符串的漂移。
      return String(data.url);
    case "data":
      return typeof data.data === "string"
        ? stringDataToUrl(data.data, mediaType)
        : `data:${mediaType};base64,${convertDataContentToBase64String(data.data)}`;
    case "text":
      return null; // 内联文本，非 url
    case "reference":
      return null; // provider 引用，同上
    default:
      warnUnhandledVariant("file_data_variant_unhandled", data);
      return null;
  }
}

/**
 * 把一个 file / image 的 data 物化成 UI FileUIPart 并入队。取不出可用 url（`fileDataToUrl` → null）则丢弃 + warn，
 * **绝不入队 url 为空/非法的 part**（否则回投影 `new URL` 会崩）。assistant-file / user-file / user-image 三处共用，
 * 保证 null 守卫 + FileUIPart 形状 + warn key 只此一份。
 */
function pushFilePart(parts: MessagePart[], data: FilePart["data"], mediaType: string, filename?: string): void {
  const url = fileDataToUrl(data, mediaType);
  if (url === null) {
    log.warn("file_part_unmaterializable", { mediaType, filename });
    return;
  }
  parts.push({ type: "file", mediaType, url, ...(filename !== undefined ? { filename } : {}) } as MessagePart);
}

// ============================================================================
// Parts 转换
// ============================================================================

/** assistant ModelMessage 的 content parts → UIMessage parts（按 `part.type` 穷尽分派）。 */
function toAssistantParts(
  content: AssistantContent,
  resultIndex: Map<string, ToolResultData>,
  approvalIndex: Map<string, ApprovalData>,
): MessagePart[] {
  if (typeof content === "string") {
    return content ? [{ type: "text", text: content }] : [];
  }

  const parts: MessagePart[] = [];

  for (const part of content) {
    switch (part.type) {
      case "text":
        if (part.text) parts.push({ type: "text", text: part.text });
        break;

      case "reasoning":
        // 透传 providerOptions → providerMetadata，保住 Anthropic thinking 签名：丢了它，压缩过的 tool-use 轮
        // 会因签名缺失被 provider 拒（见 __tests__/roundtrip-fidelity）。回投影时 SDK 会映射回 providerOptions。
        parts.push({
          type: "reasoning",
          text: part.text,
          ...(part.providerOptions ? { providerMetadata: part.providerOptions } : {}),
        });
        break;

      case "file":
        pushFilePart(parts, part.data, part.mediaType, part.filename);
        break;

      case "tool-call": {
        const result = resultIndex.get(part.toolCallId);
        const approval = approvalIndex.get(part.toolCallId);
        parts.push(toToolCallPart(part, result, approval));
        break;
      }

      case "tool-result":
        // providerExecuted 的内联 result 已在 buildToolIndexes 索引、并在其 tool-call 处合并；此处跳过。
        break;

      case "tool-approval-request":
        // approval 已在 buildToolIndexes 关联、并在 tool-call 处附加到 ToolUIPart；此处跳过。
        break;

      case "custom":
      case "reasoning-file":
        // provider 专属 / 罕见的 assistant part：UIMessage 侧无对应承载，丢弃（不影响工具配对与文本恢复）。
        break;

      default:
        // AssistantContent 的 8 个 part 变体已被上面穷尽 → part 在此为 never；SDK 加新 part 时编译失败。
        warnUnhandledVariant("assistant_content_part_unhandled", part);
        break;
    }
  }

  return parts;
}

/** 将 user ModelMessage 的 content 转为 UIMessage parts */
function toUserParts(content: UserContent): MessagePart[] {
  if (typeof content === "string") {
    return content ? [{ type: "text", text: content }] : [];
  }

  const parts: MessagePart[] = [];
  for (const part of content) {
    switch (part.type) {
      case "text":
        if (part.text) parts.push({ type: "text", text: part.text });
        break;
      case "image":
        // 模型 ImagePart（image: DataContent | URL）→ UI FileUIPart(url)。mediaType 可缺省，回退到通配。
        pushFilePart(parts, part.image, part.mediaType ?? "image/*");
        break;
      case "file":
        pushFilePart(parts, part.data, part.mediaType, part.filename);
        break;
      default:
        // UserContent 的 3 个 part 变体（text/image/file）已穷尽 → part 在此为 never；SDK 加新 part 时编译失败。
        warnUnhandledVariant("user_content_part_unhandled", part);
        break;
    }
  }
  return parts;
}

/** 根据 tool-call part、result 数据和 approval 数据构建 ToolUIPart */
function toToolCallPart(
  toolCall: ToolCallPart,
  result: ToolResultData | undefined,
  approval: ApprovalData | undefined,
): MessagePart {
  const base = {
    type: `tool-${toolCall.toolName}`,
    toolCallId: toolCall.toolCallId,
    toolName: toolCall.toolName,
    providerExecuted: toolCall.providerExecuted,
  };

  if (!result) {
    if (approval && !approval.approved) {
      return { ...base, state: "output-denied", input: toolCall.input, approval } as MessagePart;
    }
    return {
      ...base,
      state: "input-available",
      input: toolCall.input,
      ...(approval ? { approval } : {}),
    } as MessagePart;
  }

  switch (result.state) {
    case "output-available":
      return {
        ...base,
        state: "output-available",
        input: toolCall.input,
        output: result.output,
        ...(approval ? { approval } : {}),
      } as MessagePart;
    case "output-error":
      if (approval && !approval.approved) {
        return { ...base, state: "output-denied", input: toolCall.input, approval } as MessagePart;
      }
      return {
        ...base,
        state: "output-error",
        input: toolCall.input,
        errorText: result.errorText,
        ...(approval ? { approval } : {}),
      } as MessagePart;
    case "output-denied":
      return {
        ...base,
        state: "output-denied",
        input: toolCall.input,
        approval: approval ?? { id: toolCall.toolCallId, approved: false, reason: result.reason },
      } as MessagePart;
    default:
      // ToolResultData 是本文件自有的闭合联合（仅上面 3 态）→ result 在此为 never；到达即本文件引入了 bug。
      return assertNever(result);
  }
}
