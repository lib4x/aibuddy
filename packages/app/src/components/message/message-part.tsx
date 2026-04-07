import { memo, useMemo } from "react";
import type { FileUIPart, TextUIPart } from "ai";
import { isDataUIPart, isFileUIPart, isReasoningUIPart, isTextUIPart, isToolUIPart } from "ai";

import { extractToolName } from "@zapvol/common";
import type { ToolComponentProps, ToolInlineComponentProps, ZapvolMessagePart, ZapvolToolPart } from "@zapvol/common";

import { Attachment, AttachmentInfo, AttachmentPreview, Attachments } from "@/components/ai-elements/attachments";
import { MessageContent, MessageResponse } from "@/components/ai-elements/message";
import { Reasoning, ReasoningContent, ReasoningTrigger } from "@/components/ai-elements/reasoning";
import { ToolInlineComponent, UnknownToolComponent } from "@/components/ai-elements/tool-inline";
import { ToolViewProvider } from "@/components/ai-elements/tool-view";
import { useActiveToolCallId, useToolActions } from "@/stores/tool-store";
import { clientToolConfigs } from "@/tools/client-tool-configs";
import type { MessagePartRenderer } from "@/tools/components/write-todos";

// ── 1. Text Part ──────────────────────────────────────────────

const TextPartComponent = ({ part, isStreaming }: { part: TextUIPart; isStreaming?: boolean }) => {
  return (
    <MessageContent>
      <MessageResponse isStreaming={isStreaming}>{part.text}</MessageResponse>
    </MessageContent>
  );
};

const TextPart = memo(TextPartComponent, (prev, next) => {
  return prev.part.text === next.part.text && prev.isStreaming === next.isStreaming;
});

// ── 2. Subpart Renderer (for write_todos subparts) ──────────

/** 稳定的 subpart 渲染器，传给 WriteTodosComponent 用于渲染嵌套的 subparts */
const SubpartRenderer: MessagePartRenderer = memo(
  ({ part, isStreaming }: { part: ZapvolMessagePart; isStreaming?: boolean }) => (
    <MessagePartComponent part={part} isStreaming={isStreaming} />
  ),
);

// ── 3. Tool Part ──────────────────────────────────────────────

const ToolPartComponent = ({ part, addToolOutput, addToolApprovalResponse }: ToolComponentProps) => {
  const { setActiveToolCallId } = useToolActions();
  const activeToolCallId = useActiveToolCallId();

  const toolName = extractToolName(part.type);
  const toolConfig = useMemo(() => clientToolConfigs[toolName], [toolName]);

  const InlineComponent = toolConfig?.inlineComponent;
  const Component = toolConfig?.component;

  // 0. 未知工具的默认渲染
  if (!toolConfig) {
    return <UnknownToolComponent part={part} toolName={toolName} />;
  }

  // 1. hitl 模式：消息流内联统一由 inlineComponent 处理所有 state
  if (toolConfig.displayMode === "hitl") {
    if (!InlineComponent) return null;
    return (
      <ToolViewProvider displayMode={toolConfig.displayMode}>
        <InlineComponent
          part={part}
          isSelected={activeToolCallId === part.toolCallId}
          addToolOutput={addToolOutput}
          addToolApprovalResponse={addToolApprovalResponse}
        />
      </ToolViewProvider>
    );
  }

  // 2. panel / modal 模式：消息流中渲染 inlineComponent
  if (toolConfig.displayMode !== "inline") {
    return (
      <div onClick={() => setActiveToolCallId(part.toolCallId)}>
        {InlineComponent ? (
          <InlineComponent
            part={part}
            isSelected={activeToolCallId === part.toolCallId}
            addToolOutput={addToolOutput}
            addToolApprovalResponse={addToolApprovalResponse}
          />
        ) : (
          <ToolInlineComponent
            part={part}
            icon={<toolConfig.icon className="size-4" />}
            title={toolConfig.category ? `${toolConfig.category} · ${toolConfig.displayName}` : toolConfig.displayName}
            isSelected={activeToolCallId === part.toolCallId}
          />
        )}
      </div>
    );
  }

  // 3. inline 模式：优先使用 inlineComponent，否则使用 component
  if (InlineComponent) {
    return (
      <InlineComponent part={part} addToolOutput={addToolOutput} addToolApprovalResponse={addToolApprovalResponse} />
    );
  }

  if (!Component) return null;

  return (
    <ToolViewProvider displayMode={toolConfig.displayMode}>
      <Component
        part={part}
        addToolOutput={addToolOutput}
        addToolApprovalResponse={addToolApprovalResponse}
        {...({ renderMessagePart: SubpartRenderer } as Record<string, unknown>)}
      />
    </ToolViewProvider>
  );
};

const ToolPart = memo(ToolPartComponent);

// ── 3. File Part ──────────────────────────────────────────────

const FilePartComponent = ({ part, role }: { part: FileUIPart; role?: "user" | "assistant" }) => {
  const attachmentData = {
    ...part,
    id: (part as any).uploadId,
  };

  return (
    <div className={role === "user" ? "flex justify-end" : undefined}>
      <Attachments variant="list">
        <Attachment data={attachmentData}>
          <AttachmentPreview />
          <AttachmentInfo />
        </Attachment>
      </Attachments>
    </div>
  );
};

const FilePart = memo(FilePartComponent, (prev, next) => {
  return prev.part.url === next.part.url && prev.role === next.role;
});

// ── 4. Main Message Part Switch ───────────────────────────────

export interface MessagePartProps {
  part: ZapvolMessagePart;
  role?: "user" | "assistant";
  isStreaming?: boolean;
  addToolOutput?: ToolComponentProps["addToolOutput"];
  addToolApprovalResponse?: ToolComponentProps["addToolApprovalResponse"];
}

const MessagePartComponent = ({
  part,
  role,
  isStreaming = false,
  addToolOutput,
  addToolApprovalResponse,
}: MessagePartProps) => {
  // 推理过程
  if (isReasoningUIPart(part)) {
    return (
      <Reasoning isStreaming={isStreaming}>
        <ReasoningTrigger />
        <ReasoningContent>{part.text || "思考中…"}</ReasoningContent>
      </Reasoning>
    );
  }

  // 文本内容
  if (isTextUIPart(part)) {
    return <TextPart part={part} isStreaming={isStreaming} />;
  }

  // 工具调用
  if (isToolUIPart(part)) {
    return <ToolPart part={part} addToolOutput={addToolOutput} addToolApprovalResponse={addToolApprovalResponse} />;
  }

  // 文件附件
  if (isFileUIPart(part)) {
    return <FilePart part={part} role={role} />;
  }

  // 数据部分
  if (isDataUIPart(part)) {
    return null;
  }

  return null;
};

/**
 * parts 数量多，只有最后一个 part 在变化，所以使用 memo 优化性能
 */
export const MessagePart = memo(MessagePartComponent);
