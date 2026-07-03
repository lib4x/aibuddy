import { Fragment, memo, useState, type ReactNode } from "react";
import type { FileUIPart, TextUIPart } from "ai";
import { isDataUIPart, isFileUIPart, isReasoningUIPart, isTextUIPart, isToolUIPart } from "ai";
import { ChevronDown, ChevronUp, Paperclip } from "lucide-react";
import { useTranslation } from "react-i18next";

import { extractToolName } from "@zapvol/common";
import type { ToolComponentProps, ZapvolMessagePart } from "@zapvol/common";

import { cn, getToolStatus } from "@/lib/utils";
import { FileChip } from "@/components/ai-elements/file-chip";
import { MessageContent, MessageResponse } from "@/components/ai-elements/message";
import { Reasoning, ReasoningContent, ReasoningTrigger } from "@/components/ai-elements/reasoning";
import { ToolCompactRow } from "@/components/ai-elements/tool-compact-row";
import { UnknownToolComponent } from "@/components/ai-elements/tool-inline";
import { ToolViewProvider } from "@/components/ai-elements/tool-view";
import { getAuthToken } from "@/api/auth-token";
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

// Stored file parts carry `{ path, uploadId }` but no `url` (bytes live in the
// sandbox / staging, not a public URL). Point the attachment at the serving
// endpoint so preview/download works. Bearer auth can't ride an <img src>
// header, so the token goes in the query (internal tool — acceptable).
function uploadUrlFor(uploadId: string | undefined): string | undefined {
  if (!uploadId) return undefined;
  const token = getAuthToken();
  return `/api/attachments/${uploadId}${token ? `?token=${encodeURIComponent(token)}` : ""}`;
}

/** FileUIPart → Attachment data (resolves the serving URL + a stable id). */
function attachmentDataFor(part: FileUIPart, fallbackId: string) {
  const uploadId = (part as { uploadId?: string }).uploadId;
  return {
    ...part,
    id: uploadId ?? fallbackId,
    url: part.url ?? uploadUrlFor(uploadId),
  };
}

// ≥ this many files in one group → fold to a single summary chip by default
// (keeps the chat stream one-line-per-part, matching the tool-row textlike
// posture). Below it, files render flat — no fold worth the extra click.
const FILE_COLLAPSE_THRESHOLD = 3;

// Render files as compact FileChips (the same primitive agent deliverables use,
// so inbound uploads and outbound deliverables read as one system). Images show
// an inline thumbnail; other types show a file-type icon. Clicking opens the
// file in a new tab — `data.url` is the token-bearing serving endpoint (images
// inline, docs download per Content-Disposition). Pure — shared by the flat and
// expanded states below.
function renderFilePills(parts: FileUIPart[]): ReactNode[] {
  return parts.map((part, i) => {
    const data = attachmentDataFor(part, String(i));
    const isImage = (data.mediaType ?? "").startsWith("image/");
    const chip = <FileChip name={data.filename ?? "attachment"} thumbnailUrl={isImage ? data.url : undefined} />;
    return data.url ? (
      <a href={data.url} key={data.id || i} rel="noopener noreferrer" target="_blank">
        {chip}
      </a>
    ) : (
      <Fragment key={data.id || i}>{chip}</Fragment>
    );
  });
}

// Render a run of attached files, mirroring the composer's inline chips so the
// pre-send and post-send views match. Grouping into a single `Attachments`
// container is what lets them wrap on one row instead of stacking as fat
// full-width rows (the old per-part `variant="list"`). Right-aligned for user
// messages to sit under the right-aligned bubble. ≥3 files fold behind a toggle
// chip (click to expand); ≤2 render flat.
const FilePartGroupComponent = ({ parts, role }: { parts: FileUIPart[]; role?: "user" | "assistant" }) => {
  const { t } = useTranslation("common");
  const [expanded, setExpanded] = useState(false);
  const collapsible = parts.length >= FILE_COLLAPSE_THRESHOLD;
  const isUser = role === "user";

  // `w-full` + `justify-end` (on the flex container itself, not an outer
  // wrapper) is what right-aligns EACH wrapped row of chips under the user's
  // right-aligned bubble — a content-width wrapper can't, since once the chips
  // wrap it spans the full column and the inner rows stay left-aligned.
  const pills = (
    <div className={cn("flex w-full flex-wrap items-start gap-2", isUser && "justify-end")}>
      {renderFilePills(parts)}
    </div>
  );

  // ≤2 files: flat pills, no toggle.
  if (!collapsible) return pills;

  // ≥3 files: a FIXED first-row toggle (expand AND collapse both live here, so
  // toggling never moves the control → no layout flicker). Pills reveal in rows
  // BELOW the toggle when expanded. `items-end` keeps the toggle + pill block
  // hugging the right edge under the user bubble.
  return (
    <div className={cn("flex w-full flex-col gap-2", isUser && "items-end")}>
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className={cn(
          "border-border/60 bg-muted/30 hover:bg-accent/60 flex cursor-pointer items-center gap-1.5 rounded-md border px-2 py-1 select-none",
          "text-foreground text-xs font-medium transition-colors",
        )}
      >
        <Paperclip className="text-muted-foreground size-3.5" />
        <span>{t("attachments.count", { count: parts.length })}</span>
        {expanded ? (
          <ChevronUp className="text-muted-foreground size-3.5" />
        ) : (
          <ChevronDown className="text-muted-foreground size-3.5" />
        )}
      </button>
      {expanded && pills}
    </div>
  );
};

export const FilePartGroup = memo(FilePartGroupComponent, (prev, next) => {
  if (prev.role !== next.role || prev.parts.length !== next.parts.length) return false;
  return prev.parts.every((p, i) => p.url === next.parts[i].url);
});

// Single-part fallback — the MessagePart switch still renders one file part at a
// time (e.g. write_todos subparts). Delegates to the group so styling stays in
// one place. MessageBody groups consecutive file parts before they reach here.
const FilePart = ({ part, role }: { part: FileUIPart; role?: "user" | "assistant" }) => (
  <FilePartGroup parts={[part]} role={role} />
);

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
    // 空思考块(display:"omitted" / 模型没产出可见思考)不显示任何外壳 —— 由 Reasoning
    // 组件自持判空(见 reasoning.tsx),这里无需再判空,照常传入 part.text 即可。
    return (
      <Reasoning isStreaming={reasoningStreaming}>
        <ReasoningTrigger />
        <ReasoningContent>{part.text}</ReasoningContent>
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
