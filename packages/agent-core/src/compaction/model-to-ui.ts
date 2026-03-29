import { generateId, type ModelMessage, type UIMessage } from "ai";

type UIMessagePart = UIMessage["parts"][number];

// 从 AI SDK ModelMessage 联合类型推导各 role 的 content 类型
type AssistantContent = Exclude<Extract<ModelMessage, { role: "assistant" }>["content"], undefined>;
type UserContent = Exclude<Extract<ModelMessage, { role: "user" }>["content"], undefined>;
type AssistantPart = Exclude<AssistantContent, string>[number];

// 从 tool ModelMessage 推导 tool-result 的 output 类型（AI SDK 未导出 ToolResultOutput）
type ToolContentPart = Extract<ModelMessage, { role: "tool" }>["content"][number];
type ToolResultPart = Extract<ToolContentPart, { type: "tool-result" }>;
type ToolResultOutput = ToolResultPart["output"];

// ============================================================================
// ModelMessage → UIMessage
// ============================================================================

/** tool-result 解析后的数据 */
type ToolResultData =
  | { state: "output-available"; output: unknown }
  | { state: "output-error"; errorText: string }
  | { state: "output-denied"; reason?: string };

/** tool-approval-response 解析后的数据 */
type ApprovalData = { id: string; approved: boolean; reason?: string };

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
function buildIndexes(messages: ModelMessage[]): {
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

/**
 * 将 assistant ModelMessage 的 content parts 转为 UIMessage parts。
 * 处理 text、reasoning、file、tool-call 四种 part 类型。
 */
function convertAssistantParts(
  content: AssistantContent,
  resultIndex: Map<string, ToolResultData>,
  approvalIndex: Map<string, ApprovalData>,
): UIMessagePart[] {
  if (typeof content === "string") {
    return content ? [{ type: "text", text: content }] : [];
  }

  const parts: UIMessagePart[] = [];

  for (const part of content) {
    switch (part.type) {
      case "text":
        if (part.text) parts.push({ type: "text", text: part.text });
        break;

      case "reasoning":
        parts.push({ type: "reasoning", text: part.text });
        break;

      case "file":
        parts.push({
          type: "file",
          mediaType: part.mediaType,
          url: typeof part.data === "string" ? part.data : "",
          filename: part.filename,
        } as UIMessagePart);
        break;

      case "tool-call": {
        const result = resultIndex.get(part.toolCallId);
        const approval = approvalIndex.get(part.toolCallId);
        const toolPart = buildToolUIPart(part, result, approval);
        parts.push(toolPart);
        break;
      }

      // tool-result (providerExecuted 场景已在 index 中处理)、tool-approval-request: 跳过
      default:
        break;
    }
  }

  return parts;
}

/** 根据 tool-call part、result 数据和 approval 数据构建 ToolUIPart */
function buildToolUIPart(
  toolCall: Extract<AssistantPart, { type: "tool-call" }>,
  result: ToolResultData | undefined,
  approval: ApprovalData | undefined,
): UIMessagePart {
  const base = {
    type: `tool-${toolCall.toolName}`,
    toolCallId: toolCall.toolCallId,
    toolName: toolCall.toolName,
    providerExecuted: toolCall.providerExecuted,
  };

  if (!result) {
    if (approval && !approval.approved) {
      return { ...base, state: "output-denied", input: toolCall.input, approval } as UIMessagePart;
    }
    return {
      ...base,
      state: "input-available",
      input: toolCall.input,
      ...(approval ? { approval } : {}),
    } as UIMessagePart;
  }

  switch (result.state) {
    case "output-available":
      return {
        ...base,
        state: "output-available",
        input: toolCall.input,
        output: result.output,
        ...(approval ? { approval } : {}),
      } as UIMessagePart;
    case "output-error":
      if (approval && !approval.approved) {
        return { ...base, state: "output-denied", input: toolCall.input, approval } as UIMessagePart;
      }
      return {
        ...base,
        state: "output-error",
        input: toolCall.input,
        errorText: result.errorText,
        ...(approval ? { approval } : {}),
      } as UIMessagePart;
    case "output-denied":
      return {
        ...base,
        state: "output-denied",
        input: toolCall.input,
        approval: approval ?? { id: toolCall.toolCallId, approved: false, reason: result.reason },
      } as UIMessagePart;
  }
}

/** 将 user ModelMessage 的 content 转为 UIMessage parts */
function convertUserParts(content: UserContent): UIMessagePart[] {
  if (typeof content === "string") {
    return content ? [{ type: "text", text: content }] : [];
  }

  const parts: UIMessagePart[] = [];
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
        } as UIMessagePart);
        break;
    }
  }
  return parts;
}

/**
 * 将 AI SDK ModelMessage[] 转换为 UIMessage[]。
 *
 * 这是 convertToModelMessages 的反向操作。
 */
export function toUIMessages(messages: ModelMessage[]): UIMessage[] {
  const { resultIndex, approvalIndex } = buildIndexes(messages);
  const uiMessages: UIMessage[] = [];

  let i = 0;
  while (i < messages.length) {
    const msg = messages[i];

    switch (msg.role) {
      case "user":
        uiMessages.push({
          id: generateId(),
          role: "user",
          parts: convertUserParts(msg.content),
        });
        i++;
        break;

      case "assistant": {
        const allParts: UIMessagePart[] = [];
        const id = generateId();

        while (i < messages.length && (messages[i].role === "assistant" || messages[i].role === "tool")) {
          const current = messages[i];
          if (current.role === "assistant") {
            if (allParts.length > 0) {
              allParts.push({ type: "step-start" } as UIMessagePart);
            }
            allParts.push(...convertAssistantParts(current.content, resultIndex, approvalIndex));
          }
          i++;
        }

        uiMessages.push({ id, role: "assistant", parts: allParts });
        break;
      }

      case "tool":
        i++;
        break;

      case "system":
        i++;
        break;

      default:
        i++;
        break;
    }
  }

  return uiMessages;
}
