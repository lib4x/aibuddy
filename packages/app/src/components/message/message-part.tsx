import { memo, type ReactNode } from "react";
import type { FileUIPart, TextUIPart } from "ai";
import { isDataUIPart, isFileUIPart, isReasoningUIPart, isTextUIPart, isToolUIPart } from "ai";
import { useTranslation } from "react-i18next";

import { extractToolName } from "@zapvol/common";
import type { ToolComponentProps, ZapvolMessagePart } from "@zapvol/common";

import { cn, getToolStatus } from "@/lib/utils";
import { Attachment, AttachmentInfo, AttachmentPreview, Attachments } from "@/components/ai-elements/attachments";
import { MessageContent, MessageResponse } from "@/components/ai-elements/message";
import { Reasoning, ReasoningContent, ReasoningTrigger } from "@/components/ai-elements/reasoning";
import { ToolCompactRow } from "@/components/ai-elements/tool-compact-row";
import { UnknownToolComponent } from "@/components/ai-elements/tool-inline";
import { ToolViewProvider } from "@/components/ai-elements/tool-view";
import { useToolActions, useToolExpandOverride } from "@/stores/tool-store";
import { clientToolConfigs, deriveDisplayMode, type ClientToolConfig } from "@/tools/client-tool-configs";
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

/**
 * Auto-policy for T2 inline-expand: the latest in-progress (input-streaming /
 * input-available) tool defaults expanded; completed tools default collapsed.
 * The user's manual click in `expandOverrides` always wins.
 */
function isInlineExpanded(
  config: ClientToolConfig,
  part: ToolComponentProps["part"],
  override: boolean | undefined,
): boolean {
  if (config.expand !== "inline") return false;
  if (override !== undefined) return override;
  const { isPending } = getToolStatus(part.state);
  return isPending;
}

const ToolPartComponent = ({ part, addToolOutput, addToolApprovalResponse }: ToolComponentProps) => {
  const { setActiveToolCallId, toggleExpand } = useToolActions();
  const { t } = useTranslation();

  const toolName = extractToolName(part.type);
  const toolConfig = clientToolConfigs[toolName];
  const expandOverride = useToolExpandOverride(part.toolCallId);

  if (!toolConfig) {
    return <UnknownToolComponent part={part} toolName={toolName} />;
  }

  const expanded = isInlineExpanded(toolConfig, part, expandOverride);
  const isInlineExpand = toolConfig.expand === "inline";
  const isPanelExpand = toolConfig.expand === "panel";

  const renderRow = (opts?: { embedded?: boolean }): ReactNode => {
    if (!toolConfig.toRow) return null;
    const ctx = { t };
    const rowProps = toolConfig.toRow(part, ctx);
    const Icon = toolConfig.icon;
    return (
      <ToolCompactRow
        part={part}
        icon={<Icon className="size-3.5" />}
        primary={rowProps.primary}
        secondary={rowProps.secondary}
        iconColor={rowProps.iconColor}
        isExpanded={isInlineExpand ? expanded : undefined}
        embedded={opts?.embedded}
        borderless={!opts?.embedded && toolConfig.tier === "T1"}
      />
    );
  };

  const renderInlineExpandedPanel = (): ReactNode => {
    if (!toolConfig.panelComponent) return null;
    const PanelComponent = toolConfig.panelComponent;
    return (
      <ToolViewProvider displayMode={deriveDisplayMode(toolConfig, true)}>
        <PanelComponent part={part} addToolOutput={addToolOutput} addToolApprovalResponse={addToolApprovalResponse} />
      </ToolViewProvider>
    );
  };

  // 横向 padding 由父层（agent-message.tsx 的 parts 容器）的 `px-1` 统一提供——
  // 让 text / tool / reasoning 一起 4px 内缩，对齐一致。
  // `mb-2` 给 tool 后面多一道 8px 空间——配合父容器 `gap-1.5`，连续两个 tool
  // 的实际间距 14px。
  const isCompactTier = toolConfig.tier === "T1";

  // T2 inline-expand：row + body 是一个整体，包在同一个 rounded soft block 里。
  // 用 bg-sidebar 跟独立 T1 chip / T2 neutral header 同色（项目统一 surface tone），
  // 保证连续 T1/T2 在 chat 流里读起来像同一组语言，只是 T2 能向下展开 body。
  // hover/active 不再额外 tint —— bg-sidebar 已是 muted 软底，再叠层会扰乱阅读节奏；
  // chevron 旋转 + cursor-pointer 已经把 affordance 表达清楚。
  if ((toolConfig.tier === "T1" || toolConfig.tier === "T2") && toolConfig.toRow) {
    if (toolConfig.tier === "T2" && isInlineExpand) {
      return (
        <div className="mb-2 w-full">
          <div className="bg-sidebar overflow-hidden rounded-lg">
            <div className="group/tool cursor-pointer" onClick={() => toggleExpand(part.toolCallId)}>
              {renderRow({ embedded: true })}
            </div>
            {expanded && renderInlineExpandedPanel()}
          </div>
        </div>
      );
    }

    // T1 (或 T2 但 expand=none / panel)：独立式 row，跟原来一致。
    // T1 inline-flex 宽度跟内容走——父 wrapper 必须一起 `w-fit`，否则 cursor-pointer
    // 死区会响应点击。`max-w-full` 是关键上限——长 secondary 会撑过 chat 列宽 →
    // truncate ellipsis 失效。
    const widthClass = isCompactTier ? "w-fit max-w-full" : undefined;
    const onRowClick = isPanelExpand ? () => setActiveToolCallId(part.toolCallId) : undefined;
    const rowClickable = isPanelExpand;
    // T1 borderless 旁白行不叠自己的 mb——间距只由父容器 gap-1.5 提供，跟 text /
    // reasoning 同为 6px，保持旁白语域统一节奏；独立 chip 的 T2 才加 mb-2 多留白。
    return (
      <div className={cn(isCompactTier ? undefined : "mb-2", widthClass)}>
        <div className={cn(rowClickable && "group/tool cursor-pointer")} onClick={onRowClick}>
          {renderRow()}
        </div>
      </div>
    );
  }

  // Component-driven (T3 + component-based T1/T2 like kanban).
  if (toolConfig.component) {
    const Component = toolConfig.component;
    const onClick = isPanelExpand ? () => setActiveToolCallId(part.toolCallId) : undefined;
    // mb 规则：
    // - 组件型 T1（仅 view_skill）跟 borderless 旁白行一样不叠 mb，间距交给容器 gap-1.5。
    // - write_todos 是「链式自管间距」组件：连续 todo 由 QueueSection 的虚线 connector
    //   串成一条连续清单，再叠 mb-2 会把相邻 todo 推到 14px，读起来像两个不相干的工具。
    //   去掉 mb-2 → 间距只剩 gap-1.5 的 6px，与 T1 旁白行同节奏；connector 的 bottom
    //   也对应调成 -16（见 queue.tsx）。
    // - 其余组件型 T3 保持 mb-2（14px tool-to-tool 呼吸感）。
    const isChainTool = toolName === "write_todos";
    return (
      <div
        className={cn(isCompactTier || isChainTool ? undefined : "mb-2", isPanelExpand && "group/tool cursor-pointer")}
        onClick={onClick}
      >
        <ToolViewProvider displayMode={deriveDisplayMode(toolConfig)}>
          <Component
            part={part}
            addToolOutput={addToolOutput}
            addToolApprovalResponse={addToolApprovalResponse}
            {...({ renderMessagePart: SubpartRenderer } as Record<string, unknown>)}
          />
        </ToolViewProvider>
      </div>
    );
  }

  return null;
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
  // 推理过程：每段 reasoning 用它自己的 part.state 判定是否还在思考，而不是整轮的
  // isStreaming —— 否则 MiniMax 这种多段 reasoning 的模型，每一段结束后视图仍显示
  // “思考中”，要等整轮结束才一起收起。part.state 缺失时（历史消息 / 不报 state 的
  // provider）回退到整轮 isStreaming。
  if (isReasoningUIPart(part)) {
    const reasoningStreaming = part.state ? part.state === "streaming" : isStreaming;
    return (
      <Reasoning isStreaming={reasoningStreaming}>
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
