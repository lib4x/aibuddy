"use client";

import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { CircleAlert, CircleX, type LucideIcon } from "lucide-react";
import { createPortal } from "react-dom";

import { extractToolName } from "@aibuddy/common";
import type { AppToolPart, ToolDisplayMode } from "@aibuddy/common";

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

const TOOL_STATE_BADGE_TEXT: Record<AppToolPart["state"], string> = {
  "input-streaming": "text-muted-foreground",
  "input-available": "text-muted-foreground",
  "approval-requested": "text-warning",
  "approval-responded": "text-muted-foreground",
  "output-available": "text-muted-foreground",
  "output-error": "text-destructive",
  "output-denied": "text-warning",
};

export function getToolStateBadge(status: AppToolPart["state"]) {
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

  if (displayMode === "inline-expanded") {
    // T2 inline expand body: 不再画 bg / rounded —— 外层 message-part 的统一
    // 容器已经把 row 头部 + body 包成一整块同色软底了。这里只做 layout 容器，
    // 内容自然撑高（max-h cap 在 ToolScrollArea），不预占空间。
    return <div className={cn("w-full", className)}>{children}</div>;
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
  state: AppToolPart["state"];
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

  // inline-expanded 模式：身份由 message-part 上方的 T1 row 承担，header 不再画
  if (displayMode === "inline-expanded") {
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
  const { displayMode } = useToolViewContext();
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

  // inline-expanded：Root 走 content-sized（短内容自然 shrink），max-h-56 cap 放
  // 在 Viewport 自身上而不是 Root —— Radix Viewport 默认 `size-full` 在 Root 只有
  // max-h 没有 explicit height 时会塌成 0；max-h 直接挂 Viewport 才让 overflow
  // 触发。这样跟 panel / inline 共用同一套 ScrollAreaShadow 的上下渐变阴影。
  if (displayMode === "inline-expanded") {
    return (
      <ScrollAreaShadow
        className={className}
        viewportClassName="max-h-56 overscroll-contain"
        // 外层 message-part 容器是 bg-sidebar，渐变阴影也用 from-sidebar 才能跟
        // 周围色块无缝融合，不会在 14rem 触顶时出现 background-tinted 异色条带。
        shadowFromClass="from-sidebar"
        enableStartShadow
        enableEndShadow
        // 14rem 小框里 4px 默认条几乎看不见，给到 8px 才有"抓得到"的视觉份量；
        // 跟 codex 那种感观一致 —— 比 panel/inline 的细条略粗一点点。
        scrollBarSize={hideScrollbar ? 0 : 8}
        onScrollStateChange={handleScrollStateChange}
        ref={(root) => {
          viewportRef.current = root?.querySelector<HTMLDivElement>("[data-slot='scroll-area-viewport']") ?? null;
        }}
      >
        {children}
      </ScrollAreaShadow>
    );
  }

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
  state?: AppToolPart["state"];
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

  // inline-expanded 模式：身份由 T1 row 上方承担，path/command/query 之类的
  // primary slot 不再需要在 body 顶部重复，整个 header 隐藏。
  if (displayMode === "inline-expanded") {
    return null;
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
// ToolHeaderSearch — 裸文本 query,family identity 由 ① ToolIcon 担当
// ---------------------------------------------------------------------------
// 自然语言 query (tavily / exa_*) 用引号包裹 + sans;代码 pattern (grep / glob)
// 用 mono 不加引号——pattern 自身就是代码,引号反而是污染。
// 移除原 pill (bg-muted/50 rounded-full ring) 让 portal content 跟 fs path /
// task title 视觉规格统一,header chrome 不再嵌套 input-shape 容器。

interface ToolHeaderSearchProps {
  query: string | undefined;
  placeholder?: string;
  /** Use mono font for code-pattern queries (grep regex, glob pattern) */
  mono?: boolean;
}

export function ToolHeaderSearch({ query, placeholder = "Searching...", mono = false }: ToolHeaderSearchProps) {
  if (!query) {
    return <span className="text-muted-foreground/60 min-w-0 truncate text-sm">{placeholder}</span>;
  }
  if (mono) {
    return <span className="text-foreground/90 min-w-0 truncate font-mono text-xs">{query}</span>;
  }
  return <span className="text-foreground/90 min-w-0 truncate text-sm">{`"${query}"`}</span>;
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
// ToolHeaderFile — OS 文件窗口风(Finder / Explorer):file-type 图标 + 文件名(sans)
// ---------------------------------------------------------------------------
// 与 ToolHeaderPath(IDE 等宽路径)是两种语域:Path 表达"agent 碰了某代码路径",
// File 表达"这是一份文档"。区别即原生文件窗口的三个标志——
//   ① 随扩展名变化的 file-type 图标(最强的"这是文件"信号)
//   ② 文件名走 sans + medium(等宽=代码,sans=文档),是唯一被强调的主体(核心)
//   ③ 目录整体塌成单个 "…" —— 沙箱目录常是 UUID 等噪声,具体目录名展示价值低于干扰,
//      所以不保留任何一级,只用 "›" 把 "…" 连到文件名。完整原始路径留在 hover title。
// 图标由调用方解析后传入(fileTypeIcon),保持本原子不依赖 artifact 领域逻辑。

interface ToolHeaderFileProps {
  path: string | undefined;
  icon: LucideIcon;
  /** hover 显示的完整原始路径;默认回退到 path。 */
  title?: string;
}

export function ToolHeaderFile({ path, icon: Icon, title }: ToolHeaderFileProps) {
  if (!path) {
    return (
      <span className="text-muted-foreground/60 flex min-w-0 items-center gap-1.5 truncate text-sm">
        <Icon className="size-4 shrink-0" />
        ...
      </span>
    );
  }
  // 去掉尾分隔符 → 拆段:最后一段是文件名;只要还有上级目录,就统一塌成单个 "…"。兼容 / 与 \\。
  const cleaned = path.replace(/[/\\]+$/, "");
  const segments = cleaned.split(/[/\\]+/).filter(Boolean);
  const leaf = segments.pop() ?? cleaned;
  const hasDir = segments.length > 0;
  return (
    <span className="flex min-w-0 items-center gap-1.5 text-sm" title={title ?? path}>
      <Icon className="text-muted-foreground size-4 shrink-0" />
      {hasDir && <span className="text-muted-foreground/50 shrink-0">… ›</span>}
      <span className="text-foreground min-w-0 truncate font-medium">{leaf}</span>
    </span>
  );
}

// ---------------------------------------------------------------------------
// ToolHeaderCommand — 裸 mono,"$" 前缀标识 terminal 语境
// ---------------------------------------------------------------------------
// 跟 ToolHeaderPath 完全同字号同字族 (font-mono text-xs),靠 "$" 前缀做语义区分。
// 移除原 block (bg-foreground/5 rounded-md ring) 跟 panel header chrome 形成扁平视觉层级。

interface ToolHeaderCommandProps {
  command: string | undefined;
}

export function ToolHeaderCommand({ command }: ToolHeaderCommandProps) {
  return (
    <span className="min-w-0 truncate font-mono text-xs">
      <span className="text-muted-foreground/60">$ </span>
      <span className="text-foreground/90">{command || "..."}</span>
    </span>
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
      className={cn("text-2xs shrink-0 rounded-full px-2 py-0.5 font-mono tracking-wide whitespace-nowrap", toneClass)}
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
      <div className={cn("text-muted-foreground text-2xs flex min-w-0 items-center gap-3", className)}>{children}</div>,
      workspaceContext.footerEl,
    );
  }

  // inline-expanded：footer 跟 body 同色（都在 bg-muted/30 root 里），不画 border-t,
  // 用 padding + muted text 自然分层。状态内容右对齐，跟 Codex 截图 "✓ 成功" 一致。
  if (displayMode === "inline-expanded") {
    return (
      <div
        className={cn(
          "text-muted-foreground/70 text-2xs flex shrink-0 items-center justify-between gap-3 px-3.5 pt-1 pb-2",
          className,
        )}
      >
        {children}
      </div>
    );
  }

  return (
    <div
      className={cn(
        "text-muted-foreground bg-muted/30 text-2xs flex shrink-0 items-center justify-between border-t px-3 py-1",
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

  // inline-expanded: ToolScrollArea 自身在 inline-expanded 下走 max-h-56（content-sized
  // 兜底，避免 flex-1 在父容器 content-sized 时塌成 0 高度），这里只负责 padding。
  if (displayMode === "inline-expanded") {
    return (
      <ToolScrollArea className={className}>
        <div className="px-3.5 pt-2.5 pb-1">{children}</div>
      </ToolScrollArea>
    );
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

  // inline-expanded: footer 跟 body 同色，不画 border-t，跟 ToolStatusBar 一致
  if (displayMode === "inline-expanded") {
    return (
      <div className={cn("flex shrink-0 items-center justify-end gap-2 px-3.5 pt-1 pb-2", className)}>{children}</div>
    );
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
const FALLBACK_ITEMS: Partial<Record<AppToolPart["state"], FallbackItem>> = {
  "input-streaming": { content: <Shimmer>Loading...</Shimmer> },
  "input-available": { content: <Shimmer>Processing...</Shimmer> },
  "approval-requested": { content: <span className="text-warning">Awaiting approval...</span> },
  "approval-responded": { content: <span className="text-primary">Approval response recorded.</span> },
  "output-error": { content: <span className="text-destructive">An error occurred.</span> },
  "output-denied": { content: <span className="text-warning">Operation was denied.</span> },
};

function buildFallbackContent(state: AppToolPart["state"], displayMode: ToolDisplayMode): ReactNode {
  // output-available 且工具没提供 children → "已执行无产出"的空结果态。
  // panel/modal：用系统 Empty 组件家族（带 icon chip + title + description）。
  // inline/hitl：用一行 muted 文本，跟 T2 ToolActivityCard 的 isEmptyResult 视觉对齐。
  if (state === "output-available") {
    if (displayMode === "panel" || displayMode === "modal") {
      return (
        <ToolContent stretch>
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon" className="surface-elevated-soft bg-primary/10 size-14 rounded-md">
                <CircleAlert className="text-primary size-6" strokeWidth={1.5} />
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
        <div className="flex items-center gap-2 py-1">
          <CircleAlert className="text-primary size-3.5 shrink-0" strokeWidth={1.5} />
          <span className="text-muted-foreground text-xs">No result</span>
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
  part: AppToolPart;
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

// ---------------------------------------------------------------------------
// Error helpers — shared by all tools whose error state mirrors their empty state
// ---------------------------------------------------------------------------
// 原则：error 是一种"无实际数据"的状态，应该跟 empty 共享视觉容器，只换 icon
// 和 tone —— 不要漂个红 pill 在空 card 里。AI SDK 的 errorText / error 字段从
// part 上抽取（不同 transport 实现填法不同，三层 fallback 兜底）。

export function getPartErrorText(part: unknown): string | undefined {
  const p = part as { errorText?: string; error?: unknown };
  if (typeof p.errorText === "string" && p.errorText.trim()) return p.errorText.trim();
  if (p.error != null) {
    if (typeof p.error === "string") return p.error;
    if (p.error instanceof Error) return p.error.message;
    const msg = (p.error as { message?: string })?.message;
    if (typeof msg === "string") return msg;
  }
  return undefined;
}

interface ToolErrorEmptyProps {
  /** Tool part — used to extract `errorText` / `error` for the description */
  part: unknown;
  /** Short statement of what failed, e.g. "Search failed" / "Edit failed". */
  title: string;
  /** Override the description; defaults to the extracted error text or a generic fallback. */
  description?: string;
}

/**
 * Error state for tools whose empty/no-data state uses `<Empty>`. Shares the
 * same centered icon + title + description structure; only the icon tint
 * shifts to `destructive` so empty and error are visually a family.
 *
 * inline-expanded mode 走紧凑版（小 icon + 单行 title + 可选 2-行 description），
 * 配合 max-h-56 cap 不撑爆 inline body。
 */
export function ToolErrorEmpty({ part, title, description }: ToolErrorEmptyProps) {
  const { displayMode } = useToolViewContext();
  const detail = description ?? getPartErrorText(part) ?? "An unexpected error occurred.";

  // 跟 ToolEmptyResult 同一套 displayMode 分支 —— error 与 empty 是同一视觉家族,
  // 只有 panel/modal 用大 Empty 卡,其余(inline / inline-expanded / hitl)一律走紧凑原子。
  // 之前 error 只特判 inline-expanded,导致 inline 模式(搜索家族 T1)退回大卡,跟
  // 同模式下的空态高度严重失衡(大红 size-14 chip vs 小 size-5 行)。
  if (displayMode === "panel" || displayMode === "modal") {
    return (
      <Empty>
        <EmptyHeader>
          <EmptyMedia variant="icon" className="surface-elevated-soft bg-destructive/10 size-14 rounded-md">
            <CircleX className="text-destructive size-6" strokeWidth={1.5} />
          </EmptyMedia>
          <EmptyTitle>{title}</EmptyTitle>
          {/* Error text is untrusted for length: input-validation failures echo the
              whole tool input back (huge, unbreakable JSON/paths). wrap-break-word
              forces long tokens to wrap (no horizontal overflow); max-h + scroll
              bounds the height (no unbounded card). The panel is the detail surface,
              so the full text stays readable — just inside a scroll box. */}
          <EmptyDescription title={detail} className="max-h-40 w-full overflow-y-auto wrap-break-word">
            {detail}
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }

  return (
    <ToolInlineEmptyCompact
      icon={<CircleX className="text-destructive/70 size-3.5" strokeWidth={1.5} />}
      title={title}
      description={detail}
      // In the stream, an error is a scannable signal — clamp to a few lines and
      // put the full text on hover (the raw stack lives in the admin inspector).
      descriptionTitle={detail}
      clampDescription
    />
  );
}

/**
 * 紧凑空态原子：小 icon + 单行 title + 可选 muted description。
 * 不带 padding（由 ToolContent / 父容器决定），高度跟内容走，自然 ~60–80px。
 *
 * Always borderless — an empty / error is an *absence* of content, so it must be the LIGHTEST
 * element in the stream, flowing as a quiet narrative row beneath its collapsed tool line (same
 * register as the rows around it). Never box it: framing an absence makes the "nothing found"
 * notice heavier than the real content rows, which reads as inverted hierarchy. (Result bodies
 * still get their OutputCell frame — content is worth boxing; an absence is not.)
 */
function ToolInlineEmptyCompact({
  icon,
  title,
  description,
  descriptionTitle,
  clampDescription = false,
}: {
  icon: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  /** Full text for the hover `title` when `description` is clamped. */
  descriptionTitle?: string;
  /** Clamp the description to a few lines (used for error text of unknown length). */
  clampDescription?: boolean;
}) {
  // Left-aligned bare row (icon + title/description column) — mirrors the collapsed ToolCompactRow
  // grammar so an empty reads as one quiet narrative line, not a centered "mini empty card".
  // Scale: an empty is a SUBORDINATE notice (content is absent), so the whole block sits at the
  // text-xs tier — below the text-sm collapsed row and result content — and is told apart title vs
  // description by weight + contrast, not size (text-2xs is reserved for badges, not readable text).
  // Rhythm: title↔description are a TIGHT pair (snug line-heights + a hair of gap) so their spacing
  // is clearly less than the icon↔text gap — proximity groups them into one message.
  // No horizontal padding: the icon lands in the SAME left column as the collapsed row's icon
  // above it (both size-3.5, both gap-2 to text) so the empty reads as a clean sibling line in the
  // stream, not an indented island. Title is normal-weight muted (≤ the rows' contrast) — an empty
  // must never be the heaviest text in the stream; the (!) icon is the only signal it needs.
  return (
    <div className="flex items-center gap-2 py-1">
      <span className="shrink-0">{icon}</span>
      <div className="min-w-0 space-y-0.5">
        <span className="text-muted-foreground block text-xs leading-tight">{title}</span>
        {description && (
          <span
            title={descriptionTitle}
            className={cn(
              // wrap-break-word: an unbreakable token (long path / echoed JSON) must
              // wrap instead of overflowing and forcing a horizontal scroll.
              "text-muted-foreground/70 block text-xs leading-snug wrap-break-word",
              // line-clamp caps vertical growth so a giant error can't turn one tool
              // row into a wall of text; full text is on hover / in the admin inspector.
              clampDescription && "line-clamp-3",
            )}
          >
            {description}
          </span>
        )}
      </div>
    </div>
  );
}
