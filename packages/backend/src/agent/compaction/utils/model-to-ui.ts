/**
 * ModelMessage[] → UIMessage[] 反向转换
 *
 * AI SDK 提供 convertToModelMessages（UIMessage → ModelMessage），
 * 本模块实现其反向操作：将 ModelMessage[] 还原为 UIMessage[]。
 *
 * 用于 compaction 流程中需要在 UI 层面操作消息（如工具截断）后再转回 ModelMessage 的场景。
 */

import {
  generateId,
  type AssistantContent,
  type ModelMessage,
  type ToolCallPart,
  type ToolResultPart,
  type UIMessage,
  type UserContent,
} from "ai";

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
// 公开 API
// ============================================================================

/**
 * 将 AI SDK ModelMessage[] 转换为 UIMessage[]。
 *
 * 这是 convertToModelMessages 的反向操作。
 */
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
        const id = generateId();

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

        uiMessages.push({ id, role: "assistant", parts: allParts });
        break;
      }

      case "tool":
      case "system":
      default:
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
          indexToolResult(resultIndex, part.toolCallId, part.output);
        } else if (part.type === "tool-approval-request") {
          approvalIdToToolCallId.set(part.approvalId, part.toolCallId);
        }
      }
    } else if (msg.role === "tool") {
      for (const part of msg.content) {
        if (part.type === "tool-result") {
          indexToolResult(resultIndex, part.toolCallId, part.output);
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

/** 将单个 tool-result output 写入索引 */
function indexToolResult(index: Map<string, ToolResultData>, toolCallId: string, output: ToolResultOutput): void {
  switch (output.type) {
    case "text":
      try {
        index.set(toolCallId, { state: "output-available", output: JSON.parse(output.value) });
      } catch {
        index.set(toolCallId, { state: "output-available", output: output.value });
      }
      break;
    case "json":
      index.set(toolCallId, { state: "output-available", output: output.value });
      break;
    case "error-text":
      index.set(toolCallId, { state: "output-error", errorText: output.value });
      break;
    case "execution-denied":
      index.set(toolCallId, { state: "output-denied", reason: output.reason });
      break;
  }
}

// ============================================================================
// Parts 转换
// ============================================================================

/**
 * 将 assistant ModelMessage 的 content parts 转为 UIMessage parts。
 * 处理 text、reasoning、file、tool-call 四种 part 类型。
 */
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
        // Carry providerOptions → providerMetadata so the Anthropic thinking SIGNATURE survives
        // the round-trip. Without it, a compacted tool-use turn loses its signature and the
        // provider rejects it (see compaction/__tests__/roundtrip-fidelity). convertToModelMessages
        // maps UI `providerMetadata` back to model `providerOptions`.
        parts.push({
          type: "reasoning",
          text: part.text,
          ...(part.providerOptions ? { providerMetadata: part.providerOptions } : {}),
        });
        break;

      case "file":
        parts.push({
          type: "file",
          mediaType: part.mediaType,
          url: typeof part.data === "string" ? part.data : "",
          filename: part.filename,
        } as MessagePart);
        break;

      case "tool-call": {
        const result = resultIndex.get(part.toolCallId);
        const approval = approvalIndex.get(part.toolCallId);
        parts.push(toToolCallPart(part, result, approval));
        break;
      }

      // tool-result (providerExecuted 场景已在 index 中处理)、tool-approval-request: 跳过
      default:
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
      case "file":
        parts.push({
          type: "file",
          mediaType: part.mediaType,
          url: typeof part.data === "string" ? part.data : "",
          filename: part.filename,
        } as MessagePart);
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
  }
}
