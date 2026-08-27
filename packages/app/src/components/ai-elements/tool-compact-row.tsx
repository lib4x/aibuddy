"use client";

import type { ReactNode } from "react";
import { Ban, ChevronDown, ChevronRight, XCircle } from "lucide-react";

import type { AppToolPart } from "@aibuddy/common";

import { cn, getToolStatus } from "@/lib/utils";

import { Shimmer } from "./shimmer";

/**
 * T1 / T2-row primary 复合渲染:verb · target,二者**同色调同字体**(都继承 row 基色
 * 与主体字体),仅靠中圆点 muted/50 分隔。颜色 / 字体都不编码语法角色 —— verb 和 target
 * 在旁白里同等重要,target(路径 / slug / 命令 / pattern)也用主体字体而非 mono,
 * 让整行读成一句连贯旁白、跟 text / reasoning 有整体感,不因等宽字体割裂。
 *
 * ToolCompactRow primary 的单一来源 —— memory / fs / skill 的 toRow、以及搜索行
 * (SearchReasoning)都用它构造 primary,保证 verb · target 的字色/间距/分隔一致。
 */
export function buildVerbWithTarget(
  verb: string,
  target: ReactNode,
  opts?: { separator?: "dot" | "space" },
): ReactNode {
  return (
    <>
      <span>{verb}</span>
      {target != null && target !== "" && (
        <>
          {/* separator="space":单词 verb + 直接宾语(Read config.ts / Ran cmd),读成一句话;
              默认 "dot":多词 verb(Save memory / Web search)与 target 之间用中点分界。 */}
          {opts?.separator === "space" ? " " : <span className="text-muted-foreground/50 mx-1">·</span>}
          <span>{target}</span>
        </>
      )}
    </>
  );
}

/**
 * ToolCompactRow — compact single-line tool view primitive.
 *
 * 三种呈现（由 `embedded` / `borderless` 控制）：
 *
 *   1. borderless (T1)  — 旁白语域：无 bg / border / rounded，icon + 文本直接排进
 *      内容流，左边缘与 text / reasoning 对齐。T1 工具都是只读零产物的「agent 做了
 *      X」叙述（memory / recall / team_* / view_*），语义上跟 reasoning
 *      同类，所以视觉上也归入旁白，不抢眼。
 *   2. chip (default)   — expand≠inline 的独立 T2（如 workbench_get_company）：rounded-md +
 *      bg-sidebar 的 chip 形态，表示「这是一个有存在感的动作」。
 *   3. embedded         — T2 inline-expand 卡片的头部：去掉自身 chrome，由外层
 *      容器统一承载 bg / rounded，row 仅画文字 + chevron，与下方 body 同属一块。
 *
 * 产物语域（T2 chip / 卡片、T3 组件）才有边框/背景；旁白语域（T1 + reasoning）没有。
 * 这样 operator 一眼能分清「agent 在叙述」vs「这里产出了要审的东西」。
 *
 * Layout:
 *
 *   ▦  Primary · secondary                              ▸
 */

interface ToolCompactRowProps {
  part: AppToolPart;
  /** Action icon (replaced by XCircle on error, Ban on user-cancel). */
  icon: ReactNode;
  /** Primary content (e.g., "Loaded hr-talent-mapping", "Searched 'X'"). */
  primary: ReactNode;
  /** Optional secondary muted line, separated by a middle dot. */
  secondary?: ReactNode;
  /** Tailwind color class for the action icon when state is "done". */
  iconColor?: string;
  /**
   * Tailwind color class for the secondary value (e.g. shell's "Exit N" in
   * text-warning). Puts the status signal on the informative token instead of
   * overloading the identity icon — icon stays a stable "which tool" marker.
   * Ignored while pending (the metric isn't known yet).
   */
  secondaryColor?: string;
  /**
   * When the row is the header of a T2 inline-expand block, pass `true` to
   * flip the chevron from "▸" (collapsed) to "▾" (expanded). Pass undefined
   * for non-expandable rows — the chevron stays hidden via the CSS selector.
   */
  isExpanded?: boolean;
  /**
   * 嵌入式模式：作为 T2 inline-expand 容器内的 row 头部时，去掉自身的 bg /
   * rounded / 独立宽度 —— 由外层统一容器承载视觉，row 仅画文字 + chevron。
   * 让 row 跟下方 body 视觉上是同一个块，不是分开的两层。
   */
  embedded?: boolean;
  /**
   * Borderless 旁白模式（T1 独立式）：去掉 chip 的 bg / rounded / 横向 padding，
   * icon + 文本直接排进内容流，左边缘与 text / reasoning 对齐——T1 是「过程旁白」
   * 语域，不该有 chip chrome。与 embedded 互斥：embedded 是 T2 卡片头部（外层承载
   * chrome），borderless 是 T1 无 chrome。
   */
  borderless?: boolean;
}

export function ToolCompactRow({
  part,
  icon,
  primary,
  secondary,
  iconColor,
  secondaryColor,
  isExpanded,
  embedded,
  borderless,
}: ToolCompactRowProps) {
  const { isPending, isError, isCancelled } = getToolStatus(part);

  // On error the tool's normal secondary is stale/meaningless, and the raw backend
  // message isn't localized — so hide it on the row. The failure is carried by the
  // red ✕ icon + the destructive-dyed (localized) verb; the reason lives in the
  // expanded body (localized title + raw technical detail).
  const effectiveSecondary = isError ? undefined : secondary;
  const effectiveSecondaryColor = isError ? undefined : secondaryColor;

  return (
    <div
      className={cn(
        embedded
          ? // 嵌入式：占满外层宽度，无独立 bg / rounded，由外层统一容器承担视觉。
            // padding 保持 px-3 py-2 给文字 + chevron 留出 row chrome 的呼吸感。
            "flex w-full items-center gap-2 px-3 py-2"
          : borderless
            ? // 旁白：无 bg / border / rounded，py-0.5 给行高最小呼吸（连续工具调用要紧凑：
              // 行自带 py 比容器 gap 更占间距，py-0.5 让相邻行文字间距 ~10px 而非 ~14px）；
              // 横向不缩进，由父层 px-1 统一内缩，左边缘与 text / reasoning 对齐——T1 与
              // reasoning 同属「过程旁白」语域。错误态靠红色 XCircle 图标表达(文字不染红)，无需 bg。
              "inline-flex max-w-full items-center gap-2 py-0.5"
            : // 独立 chip（expand≠inline 的 T2，如 workbench_get_company）：rounded-md + bg 给 chip 形态。
              // 错误不再给整块红底(过于抢眼)——错误信号只落在 icon 上，chip 底色保持中性。
              "bg-sidebar inline-flex max-w-full items-center gap-2 rounded-md px-2.5 py-2",
      )}
    >
      <span
        className={cn(
          "shrink-0 transition-colors",
          isError
            ? "text-destructive"
            : isCancelled
              ? "text-muted-foreground/50"
              : cn(iconColor ?? "text-muted-foreground", "group-hover/tool:text-foreground"),
        )}
      >
        {isError ? <XCircle className="size-3.5" /> : isCancelled ? <Ban className="size-3.5" /> : icon}
      </span>
      {/* primary 独立 truncate;secondary 独立 shrink-0 常驻 —— 右侧度量(时长 / Exit /
          行数 / size)不因左侧长内容(命令 / 文件名)消失:primary 在自身右端出 ellipsis,
          secondary 始终完整。两者包在同一 min-w-0 文本组,组内靠 " · " 分隔(不占 row 的 gap-2)。
          字号:borderless（T1 旁白）text-sm 普通字重 muted（跟 reasoning 同语域);chip / embedded
          的 T2 产物 text-xs font-medium foreground/85（小一号、更有存在感,有意为之)。
          shimmer 仅在 primary / secondary 为纯字符串且 pending 时启用。 */}
      <div className="flex min-w-0 items-baseline">
        {isPending && typeof primary === "string" ? (
          <Shimmer as="span" className={cn("min-w-0 truncate", borderless ? "text-sm" : "text-xs font-medium")}>
            {primary}
          </Shimmer>
        ) : (
          <span
            className={cn(
              "min-w-0 truncate transition-colors",
              borderless ? "text-sm" : "text-xs font-medium",
              // Error → dye the verb destructive (a real failure warrants it, unlike a
              // neutral read); cancelled → dimmed; else the normal narrative color.
              isError
                ? "text-destructive/90"
                : isCancelled
                  ? "text-muted-foreground/50"
                  : borderless
                    ? "text-muted-foreground group-hover/tool:text-foreground"
                    : "text-foreground/85 group-hover/tool:text-foreground",
            )}
          >
            {primary}
          </span>
        )}
        {effectiveSecondary && (
          <span className={cn("shrink-0 whitespace-nowrap", borderless ? "text-sm" : "text-xs font-medium")}>
            <span className="text-muted-foreground/50 mx-1">·</span>
            {isPending && typeof effectiveSecondary === "string" ? (
              <Shimmer as="span" className="text-muted-foreground/70 font-normal">
                {effectiveSecondary}
              </Shimmer>
            ) : (
              // 默认计数随 hover 与 primary 一起升一档(muted/70 → muted-foreground),整行作为
              // 一个交互单元响应,但仍低于 primary 的 foreground —— 主次差保留。语义色 secondary
              // (如 Exit N 的 warning)不参与:那是状态信号,不能因 hover 闪动。
              // 空态行不套 .group/tool,此 hover 不触发 —— 不可交互的行本就无 hover 反馈。
              <span
                className={cn(
                  "font-normal transition-colors",
                  effectiveSecondaryColor ?? "text-muted-foreground/70 group-hover/tool:text-muted-foreground",
                )}
              >
                {effectiveSecondary}
              </span>
            )}
          </span>
        )}
      </div>
      {/* "可展开" affordance：仅在 group/tool 父级存在时显形（clickable tools）。
          T2 inline 展开后切到 ChevronDown，跟整体高度无关，只交换图标语义。 */}
      {isExpanded ? (
        <ChevronDown
          className="text-muted-foreground/40 ml-auto hidden size-3.5 shrink-0 [.group\/tool_&]:block"
          aria-hidden
        />
      ) : (
        <ChevronRight
          className="text-muted-foreground/40 ml-auto hidden size-3.5 shrink-0 [.group\/tool_&]:block"
          aria-hidden
        />
      )}
    </div>
  );
}
