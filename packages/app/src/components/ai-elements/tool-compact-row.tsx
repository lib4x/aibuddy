"use client";

import type { ReactNode } from "react";
import { ChevronDown, ChevronRight, XCircle } from "lucide-react";

import type { ZapvolToolPart } from "@zapvol/common";

import { cn, getToolStatus } from "@/lib/utils";

import { Shimmer } from "./shimmer";

/**
 * ToolCompactRow — Tier 1 tool view primitive (single inline row).
 *
 * Design intent: T1 IS the row that T2 pins at the top of its card. Both
 * share the same height (32px via py-2) AND the same bg-sidebar tone — T2 just
 * adds a body region below. Tier promotion is purely additive: "T1 + body" = T2.
 *
 * What makes T1 lighter than T2 is NOT smaller chrome but absence of body —
 * no border, no drop shadow, no body section. Just a tinted single-line row
 * matching T2's header band 1:1. This way:
 *   - T1 + T2 stacked in the same message stream share vertical rhythm
 *   - The bg-sidebar tone unifies sidebar nav / T1 / T2 neutral header into
 *     one app-wide surface tone family
 *   - Industry sweet spot (Claude.ai / ChatGPT / Cursor land at 28–32px) is
 *     hit at the median, not the lower bound
 *
 * For read-only zero-payload tools where the user only needs "agent called
 * X with Y" — memory ops, search/recall, browser actions, list-style ops.
 *
 * Layout:
 *
 *   ▦  Primary · secondary                              ▸
 */

interface ToolCompactRowProps {
  part: ZapvolToolPart;
  /** Action icon (replaced by XCircle on error). */
  icon: ReactNode;
  /** Primary content (e.g., "Loaded hr-talent-mapping", "Searched 'X'"). */
  primary: ReactNode;
  /** Optional secondary muted line, separated by a middle dot. */
  secondary?: ReactNode;
  /** Tailwind color class for the action icon when state is "done". */
  iconColor?: string;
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
}

export function ToolCompactRow({
  part,
  icon,
  primary,
  secondary,
  iconColor,
  isExpanded,
  embedded,
}: ToolCompactRowProps) {
  const { isPending, isError } = getToolStatus(part.state);

  return (
    <div
      className={cn(
        embedded
          ? // 嵌入式：占满外层宽度，无独立 bg / rounded，由外层统一容器承担视觉。
            // padding 保持 px-3 py-2 给文字 + chevron 留出 row chrome 的呼吸感。
            "flex w-full items-center gap-2 px-3 py-2"
          : cn(
              // 独立式：inline-flex + max-w-full 跟内容走宽度，rounded-md 给自己一个 chip 形态。
              "inline-flex max-w-full items-center gap-2 rounded-md px-2.5 py-2",
              isError ? "bg-destructive/10" : "bg-sidebar",
            ),
      )}
    >
      <span
        className={cn(
          "shrink-0 transition-colors",
          isError ? "text-destructive" : (iconColor ?? "text-muted-foreground"),
        )}
      >
        {isError ? <XCircle className="size-3.5" /> : icon}
      </span>
      {/* primary + secondary 合并进同一个 truncate 容器,作为一段 left→right 自然文本。
          这样 ellipsis 只在最右端出现一次,先吃掉 secondary 尾部,再到 primary;
          避免 flexbox 按比例缩,把 primary 中段(skill name / file path 的身份标识)也切掉。
          shimmer 仍只在 primary 为纯字符串时启用——loading-only 兜底分支返回 string 走 shimmer,
          input 已可见时返回组合 JSX 走 truncate。*/}
      {isPending && typeof primary === "string" ? (
        <Shimmer as="span" className="min-w-0 truncate text-xs font-medium">
          {primary}
        </Shimmer>
      ) : (
        <span
          className={cn("min-w-0 truncate text-xs font-medium", isError ? "text-destructive" : "text-foreground/85")}
        >
          {primary}
          {secondary && (
            <>
              <span className="text-muted-foreground/50"> · </span>
              <span className="text-muted-foreground/70 font-normal">{secondary}</span>
            </>
          )}
        </span>
      )}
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
