import { memo, type ReactNode } from "react";
import type { FileUIPart, TextUIPart } from "ai";
import { isDataUIPart, isFileUIPart, isReasoningUIPart, isTextUIPart, isToolUIPart } from "ai";
import { useTranslation } from "react-i18next";

import { extractToolName } from "@zapvol/common";
import type { ToolComponentProps, ZapvolMessagePart } from "@zapvol/common";

import { cn } from "@/lib/utils";
import { Attachment, AttachmentInfo, AttachmentPreview, Attachments } from "@/components/ai-elements/attachments";
import { MessageContent, MessageResponse } from "@/components/ai-elements/message";
import { Reasoning, ReasoningContent, ReasoningTrigger } from "@/components/ai-elements/reasoning";
import { ToolActivityCard } from "@/components/ai-elements/tool-activity-card";
import { ToolCompactRow } from "@/components/ai-elements/tool-compact-row";
import { UnknownToolComponent } from "@/components/ai-elements/tool-inline";
import { ToolViewProvider } from "@/components/ai-elements/tool-view";
import { useToolActions } from "@/stores/tool-store";
import { clientToolConfigs, deriveDisplayMode } from "@/tools/client-tool-configs";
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
  const { t } = useTranslation();

  const toolName = extractToolName(part.type);
  const toolConfig = clientToolConfigs[toolName];

  if (!toolConfig) {
    return <UnknownToolComponent part={part} toolName={toolName} />;
  }

  const renderTierNode = (): ReactNode => {
    const ctx = { t };

    if (toolConfig.tier === "T1" && toolConfig.toRow) {
      const rowProps = toolConfig.toRow(part, ctx);
      const Icon = toolConfig.icon;
      return (
        <ToolCompactRow
          part={part}
          icon={<Icon className="size-3.5" />}
          primary={rowProps.primary}
          secondary={rowProps.secondary}
          iconColor={rowProps.iconColor}
        />
      );
    }
    if (toolConfig.tier === "T2" && toolConfig.toCard) {
      const cardProps = toolConfig.toCard(part, ctx);
      const Icon = toolConfig.icon;
      return (
        <ToolActivityCard
          part={part}
          icon={<Icon className="size-3.5" />}
          actionLabel={cardProps.actionLabel}
          tone={cardProps.tone}
          primary={cardProps.primary}
          secondary={cardProps.secondary}
          pills={cardProps.pills}
          bodyExtra={cardProps.bodyExtra}
        />
      );
    }

    if (toolConfig.component) {
      const Component = toolConfig.component;
      return (
        <ToolViewProvider displayMode={deriveDisplayMode(toolConfig)}>
          <Component
            part={part}
            addToolOutput={addToolOutput}
            addToolApprovalResponse={addToolApprovalResponse}
            {...({ renderMessagePart: SubpartRenderer } as Record<string, unknown>)}
          />
        </ToolViewProvider>
      );
    }
    return null;
  };

  const tierNode = renderTierNode();
  if (!tierNode) return null;

  // 横向 padding 由父层（agent-message.tsx 的 parts 容器）的 `px-1` 统一提供——
  // 让 text / tool / reasoning 一起 4px 内缩，对齐一致，同时给 T2 卡片的
  // shadow-sm 留出溢出空间（绕开 MessageBranchContent 的 overflow-hidden）。
  // `mb-2` 给 tool 后面多一道 8px 空间——配合父容器 `gap-1.5`，连续两个 tool
  // 的实际间距 14px，避免 T2 shadow 吃掉视觉间距导致两张卡贴在一起。
  const isPanelExpand = toolConfig.expand === "panel";
  // T1 是 inline-flex 宽度跟内容走——父 wrapper 必须一起 `w-fit`，否则
  // wrapper 仍占满整行，cursor-pointer 区域在 T1 右侧"死区"里也响应点击，
  // 跟 T1 视觉边界对不上。T2 维持默认 block（全宽），不动。
  const isCompactTier = toolConfig.tier === "T1";
  return (
    <div
      className={cn("mb-2", isCompactTier && "w-fit", isPanelExpand && "group/tool cursor-pointer")}
      onClick={isPanelExpand ? () => setActiveToolCallId(part.toolCallId) : undefined}
    >
      {tierNode}
    </div>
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
