"use client";

import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { Inbox } from "lucide-react";
import { createPortal } from "react-dom";

import { extractToolName } from "@zapvol/common";
import type { ToolDisplayMode, ZapvolToolPart } from "@zapvol/common";

import { cn } from "@/lib/utils";

import { CardHeader, CardTitle } from "../ui/card";
import { DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../ui/dialog";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "../ui/empty";
import { MaskScrollArea } from "../ui/mask-scroll-area";
import { ScrollAreaShadow } from "../ui/scroll-area-shadow";
import { Shimmer } from "./shimmer";
import { TOOL_STATE_ICONS, TOOL_STATE_LABELS } from "./tool-state-config";

// ---------------------------------------------------------------------------
// Context
// ---------------------------------------------------------------------------

interface ToolViewContextValue {
  displayMode: ToolDisplayMode;
}

const ToolViewContext = createContext<ToolViewContextValue | null>(null);

function useToolViewContext(): ToolViewContextValue {
  const context = useContext(ToolViewContext);
  if (!context) {
    throw new Error("ToolView components must be used within a ToolViewProvider");
  }
  return context;
}

export function ToolViewProvider({ displayMode, children }: { displayMode: ToolDisplayMode; children: ReactNode }) {
  const contextValue = useMemo(() => ({ displayMode }), [displayMode]);
  return <ToolViewContext.Provider value={contextValue}>{children}</ToolViewContext.Provider>;
}

// ---------------------------------------------------------------------------
// Workspace Slots Context
// ---------------------------------------------------------------------------
// 允许 panel 模式下的工具 chrome（ToolBarHeader / ToolStatusBar / ToolFooter）
// 将内容 portal 到 Workspace 的 Header / Footer 槽位。

interface ToolWorkspaceContextValue {
  headerEl: HTMLDivElement | null;
  footerEl: HTMLDivElement | null;
}

const ToolWorkspaceContext = createContext<ToolWorkspaceContextValue | null>(null);

export function ToolWorkspaceProvider({
  children,
  headerEl,
  footerEl,
}: {
  children: ReactNode;
  headerEl: HTMLDivElement | null;
  footerEl: HTMLDivElement | null;
}) {
  const value = useMemo(() => ({ headerEl, footerEl }), [headerEl, footerEl]);
  return <ToolWorkspaceContext.Provider value={value}>{children}</ToolWorkspaceContext.Provider>;
}

// ---------------------------------------------------------------------------
// State Badge
// ---------------------------------------------------------------------------

const TOOL_STATE_BADGE_TEXT: Record<ZapvolToolPart["state"], string> = {
  "input-streaming": "text-muted-foreground",
  "input-available": "text-muted-foreground",
  "approval-requested": "text-warning",
  "approval-responded": "text-muted-foreground",
  "output-available": "text-muted-foreground",
  "output-error": "text-destructive",
  "output-denied": "text-warning",
};

export function getToolStateBadge(status: ZapvolToolPart["state"]) {
  const icon = TOOL_STATE_ICONS[status];
  const label = TOOL_STATE_LABELS[status];

  return (
    <span className={cn("flex items-center gap-1.5 text-xs font-medium", TOOL_STATE_BADGE_TEXT[status])}>
      {icon}
      {status === "input-streaming" ? <Shimmer className="text-xs font-medium">{label}</Shimmer> : label}
    </span>
  );
}

// ---------------------------------------------------------------------------
// ToolRoot — 样式适配层（底层 API）
// 根据 displayMode 选择合适的外壳，不感知任何业务数据。
// 优先使用高层 API ToolView，仅在需要完全自定义布局时直接使用 ToolRoot。
// ---------------------------------------------------------------------------

interface ToolRootProps {
  children: ReactNode;
  className?: string;
}

export function ToolRoot({ children, className }: ToolRootProps) {
  const { displayMode } = useToolViewContext();

  if (displayMode === "modal") {
    return <div className={cn("flex min-h-0 flex-1 flex-col overflow-hidden", className)}>{children}</div>;
  }

  if (displayMode === "hitl") {
    return <div className={cn("flex min-h-0 flex-col overflow-hidden", className)}>{children}</div>;
  }

  if (displayMode === "panel") {
    // Workspace 已提供 bg-card + border + 圆角，工具内容直接平铺
    return <div className={cn("flex h-full min-h-0 w-full flex-col overflow-hidden", className)}>{children}</div>;
  }

  // inline —— 聊天流中以卡片形式展示。chrome 跟 T2 ToolActivityCard 一致：
  // 透明 body + tinted header + `surface-elevated`（components.css 中的 component class，
  // 跟随 `data-card-skin` 二选一显现 border 或 shadow，shadow 模式横向 reach 3px 配父层
  // px-1 的 4px buffer 不被裁）。
  return (
    <div className={cn("surface-elevated flex min-h-0 w-full flex-col overflow-hidden rounded-lg", className)}>
      {children}
    </div>
  );
}

// ---------------------------------------------------------------------------
// ToolHeader
// ---------------------------------------------------------------------------

interface ToolHeaderProps {
  state: ZapvolToolPart["state"];
  title: ReactNode;
  icon?: ReactNode;
  description?: string;
  className?: string;
}

export function ToolHeader({ state, title, icon, description, className }: ToolHeaderProps) {
  const { displayMode } = useToolViewContext();

  // Panel 模式下 Workspace Header 已承担身份 + 状态职责，不再渲染 ToolHeader
  if (displayMode === "panel") {
    return null;
  }

  const badge = getToolStateBadge(state);

  if (displayMode === "modal") {
    return (
      <DialogHeader className={cn("shrink-0 border-b px-3 py-2", className)}>
        <div className="flex w-full min-w-0 items-center justify-between gap-4">
          <div className="flex min-w-0 items-center gap-2">
            <DialogTitle className="shrink-0 text-base">{title}</DialogTitle>
            {description && <DialogDescription className="min-w-0 truncate text-xs">- {description}</DialogDescription>}
          </div>
          {badge && <div className="shrink-0 pr-6">{badge}</div>}
        </div>
      </DialogHeader>
    );
  }

  if (displayMode === "hitl") {
    // 用 bg-sidebar——T2 ToolActivityCard 的 neutral header 同色，draft_schedule
    // 的非 pending 态也是这个。"问题澄清"本质上是 T3 工具，header 必须跟 T2/T3
    // 工具卡 chrome 共享 surface tone，不跟主题色走。
    // header → body 靠 tonal contrast 划分（sidebar vs 透明），不加 border-b。
    return (
      <div className={cn("bg-sidebar shrink-0 px-3 py-2", className)}>
        <div className="flex w-full min-w-0 items-center justify-between gap-4">
          <div className="flex min-w-0 items-center gap-2">
            {icon && <span className="text-muted-foreground shrink-0">{icon}</span>}
            <h3 className="text-foreground shrink-0 text-sm font-semibold">{title}</h3>
            {description && <span className="text-muted-foreground min-w-0 truncate text-xs">- {description}</span>}
          </div>
        </div>
      </div>
    );
  }

  // inline
  return (
    <CardHeader className={cn("bg-muted/30 flex h-9 shrink-0 items-center border-b px-3", className)}>
      <div className="flex w-full min-w-0 items-center justify-between gap-4">
        <div className="flex min-w-0 items-center gap-2">
          <CardTitle className="shrink-0 text-sm">{title}</CardTitle>
          {description && <span className="text-muted-foreground min-w-0 truncate text-xs">- {description}</span>}
        </div>
        {badge && <div className="shrink-0">{badge}</div>}
      </div>
    </CardHeader>
  );
}

// ---------------------------------------------------------------------------
// ToolScrollArea — 底层滚动容器（带自动下滚 + ScrollAreaShadow）
// ---------------------------------------------------------------------------
// 所有工具内容区统一使用此组件，确保：
//   1. 使用自定义滚动条（ScrollAreaShadow）
//   2. 高度由父容器约束（min-h-0 flex-1），不跟随内容撑开
//   3. 流式输出自动下滚，用户上滑后暂停，滚回底部恢复

interface ToolScrollAreaProps {
  children: ReactNode;
  className?: string;
  /** 隐藏滚动条（panel 模式下常用） */
  hideScrollbar?: boolean;
}

export function ToolScrollArea({ children, className, hideScrollbar }: ToolScrollAreaProps) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const [userScrolledUp, setUserScrolledUp] = useState(false);

  // 每次渲染尝试自动下滚（用户未主动上滑时）
  useEffect(() => {
    if (userScrolledUp) return;
    const viewport = viewportRef.current;
    if (!viewport) return;
    viewport.scrollTop = viewport.scrollHeight;
  });

  const handleScrollStateChange = useCallback(
    ({
      isAtEnd,
      direction,
    }: {
      isAtStart: boolean;
      isAtEnd: boolean;
      direction: "up" | "down" | "left" | "right" | "none";
    }) => {
      if (direction === "up") setUserScrolledUp(true);
      else if (isAtEnd) setUserScrolledUp(false);
    },
    [],
  );

  return (
    <ScrollAreaShadow
      className={cn("min-h-0 flex-1", className)}
      enableStartShadow
      enableEndShadow
      scrollBarSize={hideScrollbar ? 0 : undefined}
      onScrollStateChange={handleScrollStateChange}
      ref={(root) => {
        viewportRef.current = root?.querySelector<HTMLDivElement>("[data-slot='scroll-area-viewport']") ?? null;
      }}
    >
      {children}
    </ScrollAreaShadow>
  );
}

// ---------------------------------------------------------------------------
// ToolBarHeader — 统一工具 Header 栏（底层 API）
// ---------------------------------------------------------------------------
// 用于 ToolRoot 自定义布局的工具组件，提供统一的 header 样式。
// 左侧放 children（icon、文件名、搜索框等），右侧自动放 state badge。

interface ToolBarHeaderProps {
  children: ReactNode;
  state?: ZapvolToolPart["state"];
  /** 右侧额外内容，插入在 state badge 之前 */
  trailing?: ReactNode;
  className?: string;
}

export function ToolBarHeader({ children, state, trailing, className }: ToolBarHeaderProps) {
  const { displayMode } = useToolViewContext();
  const workspaceContext = useContext(ToolWorkspaceContext);

  // Panel 模式：把 children portal 到 Workspace Header 槽位（state 由 Workspace 统一渲染）
  if (displayMode === "panel") {
    if (!workspaceContext?.headerEl) return null;
    return createPortal(
      <div className={cn("flex min-w-0 items-center gap-2", className)}>
        <div className="flex min-w-0 flex-1 items-center gap-1.5">{children}</div>
        {trailing}
      </div>,
      workspaceContext.headerEl,
    );
  }

  return (
    <div className={cn("bg-muted/30 flex h-9 shrink-0 items-center gap-2 border-b px-3", className)}>
      <div className="flex min-w-0 flex-1 items-center gap-1.5">{children}</div>
      {trailing}
      {state && <div className="shrink-0">{getToolStateBadge(state)}</div>}
    </div>
  );
}

// ---------------------------------------------------------------------------
// ToolHeaderSearch — 浏览器地址栏风格的查询胶囊
// ---------------------------------------------------------------------------
// 给 search 类工具（tavily / exa_* / grep / glob）在 header 里渲染一个
// 占据主要宽度的 input-field 胶囊：bg-muted/50 + ring-inset，无外 border，
// 让查询字符串读起来像"被压进 toolbar 的搜索框"。
//
// - 默认 sans（自然语言查询：tavily / exa_*）
// - mono prop 用于代码模式（grep / glob 的 regex / glob 表达式）

interface ToolHeaderSearchProps {
  query: string | undefined;
  placeholder?: string;
  /** Use mono font for code-pattern queries (grep regex, glob pattern) */
  mono?: boolean;
  /** Leading icon inside the pill — replaces external chip for search-class tools */
  icon?: ReactNode;
}

export function ToolHeaderSearch({ query, placeholder = "Searching...", mono = false, icon }: ToolHeaderSearchProps) {
  const isEmpty = !query;
  return (
    <div className="bg-muted/50 ring-border/30 flex max-w-md min-w-0 flex-1 items-center gap-2.5 rounded-full px-4 py-1.5 ring-1 transition-colors ring-inset">
      {icon && <span className="text-muted-foreground/70 shrink-0">{icon}</span>}
      <span
        className={cn(
          "min-w-0 truncate text-sm",
          mono && "font-mono text-xs",
          isEmpty ? "text-muted-foreground/60" : "text-foreground/90",
        )}
      >
        {query || placeholder}
      </span>
    </div>
  );
}

// ---------------------------------------------------------------------------
// ToolHeaderPath — IDE file-tab 风：dir 灰 + filename 亮（mono）
// ---------------------------------------------------------------------------

interface ToolHeaderPathProps {
  path: string | undefined;
}

export function ToolHeaderPath({ path }: ToolHeaderPathProps) {
  if (!path) {
    return <span className="text-muted-foreground/60 min-w-0 truncate font-mono text-xs">...</span>;
  }
  // Strip trailing separators so directories like "src/foo/" resolve to leaf "foo"
  const cleaned = path.replace(/[/\\]+$/, "");
  const lastSep = Math.max(cleaned.lastIndexOf("/"), cleaned.lastIndexOf("\\"));
  const dir = lastSep >= 0 ? cleaned.slice(0, lastSep + 1) : "";
  const leaf = lastSep >= 0 ? cleaned.slice(lastSep + 1) : cleaned;
  return (
    <span className="min-w-0 truncate font-mono text-xs">
      {dir && <span className="text-muted-foreground/60">{dir}</span>}
      <span className="text-foreground/90">{leaf}</span>
    </span>
  );
}

// ---------------------------------------------------------------------------
// ToolHeaderCommand — terminal block 风：bg-foreground/5 rounded-md + "$" 前缀
// ---------------------------------------------------------------------------

interface ToolHeaderCommandProps {
  command: string | undefined;
}

export function ToolHeaderCommand({ command }: ToolHeaderCommandProps) {
  return (
    <div className="bg-foreground/5 ring-border/30 flex max-w-lg min-w-0 flex-1 items-center gap-2 rounded-md px-3 py-1.5 ring-1 ring-inset">
      <span className="text-muted-foreground/60 shrink-0 font-mono text-xs">$</span>
      <span className="text-foreground/90 min-w-0 truncate font-mono text-xs">{command || "..."}</span>
    </div>
  );
}

// ---------------------------------------------------------------------------
// ToolHeaderAgent — task-card 风：sans medium 标题
// ---------------------------------------------------------------------------

interface ToolHeaderAgentProps {
  title: string | undefined;
}

export function ToolHeaderAgent({ title }: ToolHeaderAgentProps) {
  if (!title) return null;
  return <span className="text-foreground min-w-0 truncate text-sm font-medium">{title}</span>;
}

// ---------------------------------------------------------------------------
// ToolHeaderBadge — agent-class 配套：assignee / status 小徽章
// ---------------------------------------------------------------------------

type ToolHeaderBadgeTone = "primary" | "emerald" | "muted";

interface ToolHeaderBadgeProps {
  children: ReactNode;
  tone?: ToolHeaderBadgeTone;
}

export function ToolHeaderBadge({ children, tone = "primary" }: ToolHeaderBadgeProps) {
  const toneClass =
    tone === "emerald"
      ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
      : tone === "muted"
        ? "bg-muted text-muted-foreground"
        : "bg-primary/10 text-primary";
  return (
    <span
      className={cn(
        "shrink-0 rounded-full px-2 py-0.5 font-mono text-[10px] tracking-wide whitespace-nowrap",
        toneClass,
      )}
    >
      {children}
    </span>
  );
}

// ---------------------------------------------------------------------------
// ToolStatusBar — 统一工具 Footer 状态栏（底层 API）
// ---------------------------------------------------------------------------
// 用于 ToolRoot 自定义布局的工具组件，提供统一的 status bar 样式。

interface ToolStatusBarProps {
  children: ReactNode;
  className?: string;
}

export function ToolStatusBar({ children, className }: ToolStatusBarProps) {
  const { displayMode } = useToolViewContext();
  const workspaceContext = useContext(ToolWorkspaceContext);

  // Panel 模式：portal 到 Workspace Footer 左侧槽位（导航由 Workspace 自带）
  if (displayMode === "panel") {
    if (!workspaceContext?.footerEl) return null;
    return createPortal(
      <div className={cn("text-muted-foreground flex min-w-0 items-center gap-3 text-[11px]", className)}>
        {children}
      </div>,
      workspaceContext.footerEl,
    );
  }

  return (
    <div
      className={cn(
        "text-muted-foreground bg-muted/30 flex shrink-0 items-center justify-between border-t px-3 py-1 text-[11px]",
        className,
      )}
    >
      {children}
    </div>
  );
}

// ---------------------------------------------------------------------------
// ToolContent — 高层内容区（用于 ToolView 体系）
// ---------------------------------------------------------------------------

interface ToolContentProps {
  children: ReactNode;
  className?: string;
  /**
   * 当为 true 时，内容区撑满父容器剩余高度，子组件自行处理滚动。
   * 跳过 ScrollArea 包裹，改用 flex 直通容器。
   */
  stretch?: boolean;
}

export function ToolContent({ children, className, stretch }: ToolContentProps) {
  const { displayMode } = useToolViewContext();

  if (displayMode === "modal") {
    if (stretch) {
      return <div className={cn("flex min-h-0 flex-1 flex-col", className)}>{children}</div>;
    }
    return (
      <MaskScrollArea className={cn("min-h-0 flex-1", className)}>
        <div className="p-4">{children}</div>
      </MaskScrollArea>
    );
  }

  if (displayMode === "hitl") {
    return (
      <MaskScrollArea className={cn("max-h-56", className)}>
        <div className="px-4 py-4">{children}</div>
      </MaskScrollArea>
    );
  }

  if (stretch) {
    return <div className={cn("flex min-h-0 flex-1 flex-col", className)}>{children}</div>;
  }

  // panel + inline — 统一使用 ToolScrollArea
  return (
    <ToolScrollArea hideScrollbar={displayMode === "panel"} className={className}>
      <div className="px-3 py-2">{children}</div>
    </ToolScrollArea>
  );
}

// ---------------------------------------------------------------------------
// ToolFooter
// ---------------------------------------------------------------------------

interface ToolFooterProps {
  children: ReactNode;
  className?: string;
}

export function ToolFooter({ children, className }: ToolFooterProps) {
  const { displayMode } = useToolViewContext();
  const workspaceContext = useContext(ToolWorkspaceContext);

  if (displayMode === "modal") {
    return (
      <DialogFooter className={cn("bg-muted/10 shrink-0 border-t px-3 py-2 sm:justify-end", className)}>
        {children}
      </DialogFooter>
    );
  }

  if (displayMode === "hitl") {
    return <div className={cn("flex shrink-0 items-center justify-end gap-2 px-3 py-2", className)}>{children}</div>;
  }

  if (displayMode === "panel") {
    // Portal 到 Workspace Footer 区域
    if (workspaceContext?.footerEl) {
      return createPortal(children, workspaceContext.footerEl);
    }
    return null;
  }

  // inline
  return (
    <div className={cn("bg-muted/10 flex shrink-0 items-center justify-end gap-2 border-t px-3 py-2", className)}>
      {children}
    </div>
  );
}

// ---------------------------------------------------------------------------
// ToolView — 高层业务入口（推荐 API）
// 自动组合 ToolRoot + ToolHeader + 状态兜底 + ToolFooter。
// 工具组件只需提供 title、icon、footer 和各状态下的 children 内容。
// ---------------------------------------------------------------------------

type FallbackItem = { content: ReactNode; className?: string };
// output-available 不在此表——它走"empty result"的专属处理（buildFallbackContent 内的特判），
// 跟其他过程态/错误态的"一行 status 信息"语义不同。
const FALLBACK_ITEMS: Partial<Record<ZapvolToolPart["state"], FallbackItem>> = {
  "input-streaming": { content: <Shimmer>Loading...</Shimmer> },
  "input-available": { content: <Shimmer>Processing...</Shimmer> },
  "approval-requested": { content: <span className="text-warning">Awaiting approval...</span> },
  "approval-responded": { content: <span className="text-primary">Approval response recorded.</span> },
  "output-error": { content: <span className="text-destructive">An error occurred.</span> },
  "output-denied": { content: <span className="text-warning">Operation was denied.</span> },
};

function buildFallbackContent(state: ZapvolToolPart["state"], displayMode: ToolDisplayMode): ReactNode {
  // output-available 且工具没提供 children → "已执行无产出"的空结果态。
  // panel/modal：用系统 Empty 组件家族（带 icon chip + title + description）。
  // inline/hitl：用一行 muted 文本，跟 T2 ToolActivityCard 的 isEmptyResult 视觉对齐。
  if (state === "output-available") {
    if (displayMode === "panel" || displayMode === "modal") {
      return (
        <ToolContent stretch>
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon" className="surface-elevated-soft bg-muted/60 size-14 rounded-2xl">
                <Inbox className="text-muted-foreground/70 size-6" strokeWidth={1.5} />
              </EmptyMedia>
              <EmptyTitle>No result</EmptyTitle>
              <EmptyDescription>This tool completed without producing output.</EmptyDescription>
            </EmptyHeader>
          </Empty>
        </ToolContent>
      );
    }
    return (
      <ToolContent>
        <div className="flex min-h-10 items-center justify-center gap-1.5">
          <Inbox className="text-muted-foreground/40 size-3.5" strokeWidth={1.5} />
          <span className="text-muted-foreground/60 text-xs">No result</span>
        </div>
      </ToolContent>
    );
  }

  const item = FALLBACK_ITEMS[state];
  if (!item) return null;
  const minH = displayMode === "inline" ? "min-h-10" : "min-h-20";
  return (
    <ToolContent>
      <div className={`flex items-center justify-center ${minH}`}>{item.content}</div>
    </ToolContent>
  );
}

export interface ToolViewProps {
  part: ZapvolToolPart;
  title?: ReactNode;
  icon?: ReactNode;
  description?: string;
  /**
   * 工具内容区，按 part.state 条件渲染各状态的 UI。
   * 为 null/undefined 时自动渲染对应状态的默认兜底 UI。
   */
  children?: ReactNode;
  /**
   * 底栏内容，按需传入。
   */
  footer?: ReactNode;
}

/**
 * 工具视图高层入口。
 *
 * 自动处理：外壳（displayMode 适配）、Header（title + state badge）、状态兜底 UI、Footer。
 * 工具组件只需关心各状态下的内容，无需手动组合底层插槽。
 *
 * @example
 * ```tsx
 * <ToolView part={part} title="Read File" icon={<FileText />} footer={footer}>
 *   {part.state === "output-available" && <ResultView data={part.output.data} />}
 *   {part.state === "output-error" && <ErrorView />}
 * </ToolView>
 * ```
 */
export function ToolView({ part, title, icon, description, children, footer }: ToolViewProps) {
  const { displayMode } = useToolViewContext();
  const toolTitle = title ?? extractToolName(part.type);
  const content = children ?? buildFallbackContent(part.state, displayMode);

  return (
    <ToolRoot>
      <ToolHeader state={part.state} title={toolTitle} icon={icon} description={description} />
      {content}
      {footer && <ToolFooter>{footer}</ToolFooter>}
    </ToolRoot>
  );
}
