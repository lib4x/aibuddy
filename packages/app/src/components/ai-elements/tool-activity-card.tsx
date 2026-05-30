"use client";

import type { CSSProperties, ReactNode } from "react";
import { ChevronRight, Inbox, ShieldX } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { ZapvolToolPart } from "@zapvol/common";

import { cn, getToolStatus } from "@/lib/utils";

import { Shimmer } from "./shimmer";
import { TOOL_STATE_LABELS } from "./tool-state-config";

/**
 * ToolActivityCard — Tier 2 tool view primitive (card form).
 *
 * Project-wide tool view tier system:
 *
 *   T1 — `ToolCompactRow`         → single-line, read-only zero-payload tools
 *   T2 — `ToolActivityCard` (this)→ multi-line, mutations / reads with payload
 *   T3 — tool-specific component  → HITL or multi-state long loops
 *
 * Layout (Pattern D — tinted header band + transparent body, optional footer):
 *
 *   ┌─ tinted header band ────────────────────────┐
 *   │  ▦  Action label              ● State   ▸  │
 *   ├─────────────────────────────────────────────┤
 *   │ Primary subject                             │
 *   │ Secondary muted line                        │
 *   │ [chip] [chip] [chip]                        │
 *   ├─────────────────────────────────────────────┤  ← hairline (only if footer)
 *   │ 1.2s · 12:34                    [ Action ]  │  ← optional footer
 *   └─────────────────────────────────────────────┘
 *
 * Design note — why D not E (single-tone tint): T2 always renders header + rich
 * body together. Removing the band collapses the "what was called / what it
 * produced" typographic hierarchy into one flat tinted box where icon, label,
 * primary text, and secondary text all sit at equal visual weight. The band is
 * the cheap structural divider that keeps this hierarchy legible.
 */

export type ToolActivityTone = "neutral" | "primary" | "success" | "warning";

/**
 * Per-tone header band styling. 不带 hover 态——保持 card chrome 跟整套 inline
 * 视图（T3 inline / panel）语言一致，hover 信号交给 surface-elevated 的 ring/shadow
 * 自身（卡片整体）而不是 header 单独变色。
 */
const tonePalette: Record<ToolActivityTone, { headerBg: string; headerFg: string }> = {
  // neutral 跟 T1 ToolCompactRow 完全同色,让 T2 header 视觉上等于"嵌在 card
  // 顶部的 T1 行"。bg-sidebar 跟二级导航同色 —— 整个 app 形成统一的 surface
  // tone 体系。
  neutral: {
    headerBg: "bg-sidebar",
    headerFg: "text-muted-foreground",
  },
  primary: {
    headerBg: "bg-primary/8",
    headerFg: "text-primary",
  },
  success: {
    headerBg: "bg-success/10",
    headerFg: "text-success",
  },
  warning: {
    headerBg: "bg-warning/12",
    headerFg: "text-warning",
  },
};

/**
 * Approval state pill renders ONLY for approval states — the other states are
 * already unambiguous:
 *   loading             → shimmer on actionLabel
 *   output-error/denied → header bg + icon swap to XCircle
 *   output-available    → card body is the success signal (silent)
 * Approval is the only state where the user MUST be told "blocked waiting on
 * me", because the card content alone (e.g., "Delete card X?") doesn't make
 * the blocking-on-input semantics obvious.
 */
function shouldShowApprovalBadge(state: ZapvolToolPart["state"]) {
  return state === "approval-requested" || state === "approval-responded";
}

interface ToolActivityCardProps {
  part: ZapvolToolPart;
  icon: ReactNode;
  /** Color tone for the header band + icon. Defaults to "primary". */
  tone?: ToolActivityTone;
  /**
   * Header content — typically the operation's subject (file path, query,
   * command, card title). Pass JSX for code-style rendering (e.g., mono path);
   * loading shimmer is applied only when this is a plain string.
   */
  actionLabel: ReactNode;
  /** Subject of the action (e.g., card title, memory name). Bold text in body. */
  primary?: ReactNode;
  /** Muted context line under primary. */
  secondary?: ReactNode;
  /** Optional chip row at the bottom of the body. */
  pills?: ReactNode;
  /**
   * Escape valve for tool-specific rich content (mini diff, result list,
   * embedded preview). Rendered last in the body, with a small top margin.
   * Use sparingly — heavy reliance is a signal to upgrade to T3.
   */
  bodyExtra?: ReactNode;
  /**
   * Optional footer slot, rendered below a hairline divider. Two recommended
   * layouts:
   *   metadata 态：左 muted "1.2s · 12:34"，右空（默认 90% 场景）
   *   action 态：  左 muted，右 1–2 ghost button（HITL / error retry）
   * Use `ToolActivityFooter` helper for the standard split-aligned layout.
   * Pass plain ReactNode when you need full control.
   */
  footer?: ReactNode;
}

export function ToolActivityCard({
  part,
  icon,
  tone = "primary",
  actionLabel,
  primary,
  secondary,
  pills,
  bodyExtra,
  footer,
}: ToolActivityCardProps) {
  const { t } = useTranslation("tools");
  const { isPending, isError, isDone } = getToolStatus(part.state);
  const palette = tonePalette[tone];
  // bodyExtra 通常自带容器（grid / 列表 / mini-diff），独占 body 时不需要外层 py 留白
  const bodyExtraAlone = !primary && !secondary && !pills && !!bodyExtra;
  // body 区始终渲染（即便所有子项 falsy）——给卡片保留"header + body"两层结构，
  // 让 surface-elevated 的 border/shadow 围住的是完整 card 形状，避免塌成 tinted 单条。
  // 多个 T2 在同一条 message stack 时宽度一致，视觉节奏稳定（empty 状态收缩会
  // 让 stack 出现宽窄不齐——破坏 T2 作为"structured event marker"的稳定感）。
  // 终态 mini-pill：
  //   - 已完成无产出 → "No result"（inbox 灰）
  //   - 已失败 → "Failed"（xcircle destructive 弱化）
  // 真正的错误详情留给 T3 panel 承接（fs-read-file LinedText / ToolErrorEmpty 等），
  // T2 仅做"事件标记"密度的状态提示，跟 empty state 视觉对称。
  const isEmptyResult = isDone && !primary && !secondary && !pills && !bodyExtra;
  const isErrorEmpty = isError && !primary && !secondary && !pills && !bodyExtra;
  const showApproval = shouldShowApprovalBadge(part.state);

  return (
    <div className="surface-elevated w-full overflow-hidden rounded-lg">
      <div className={cn("flex items-center gap-2 px-3 py-2", palette.headerBg)}>
        <span className={cn("shrink-0", palette.headerFg)}>{icon}</span>
        {isPending && typeof actionLabel === "string" ? (
          <Shimmer as="span" className="flex-1 truncate text-xs font-medium">
            {actionLabel}
          </Shimmer>
        ) : (
          <span className={cn("flex-1 truncate text-xs font-medium", palette.headerFg)}>{actionLabel}</span>
        )}
        {showApproval && (
          <span className={cn("text-2xs flex shrink-0 items-center gap-1 font-medium", palette.headerFg)}>
            <span className="size-1 rounded-full bg-current opacity-60" aria-hidden />
            <span className="opacity-80">{TOOL_STATE_LABELS[part.state]}</span>
          </span>
        )}
        {/* "可展开"affordance：仅在 group/tool 父级存在时显形——message-part.tsx 给可点击工具
            包了 group/tool wrapper，所以这个 chevron 只对 `expand: "panel"` 的卡片可见，
            不可点工具无 group/tool 父级，CSS 选择器不命中 → 隐藏。 */}
        <ChevronRight
          className="text-muted-foreground/40 hidden size-3.5 shrink-0 [.group\/tool_&]:block"
          aria-hidden
        />
      </div>

      <div className={cn("space-y-1 px-3.5", bodyExtraAlone ? "py-1.5" : "py-2.5")}>
        {primary && <p className="text-foreground truncate text-sm leading-snug font-semibold">{primary}</p>}
        {secondary && <p className="text-muted-foreground truncate text-xs leading-snug">{secondary}</p>}
        {pills && <div className="flex flex-wrap items-center gap-1 pt-1">{pills}</div>}
        {bodyExtra && <div className={bodyExtraAlone ? undefined : "pt-2"}>{bodyExtra}</div>}
        {isEmptyResult && (
          <div className="flex flex-col items-center justify-center gap-1 py-2">
            <Inbox className="text-muted-foreground/40 size-5" strokeWidth={1.5} />
            <span className="text-muted-foreground/60 text-xs">
              {t("card.emptyResult", { defaultValue: "No result" })}
            </span>
          </div>
        )}
        {isErrorEmpty && (
          <div className="flex flex-col items-center justify-center gap-1 py-2">
            <ShieldX className="text-destructive/40 size-5" strokeWidth={1.5} />
            <span className="text-destructive/60 text-xs">
              {t("card.failed", { defaultValue: "Execution failed" })}
            </span>
          </div>
        )}
      </div>

      {/* Footer with hairline divider. Border softer than the outer
          surface-elevated border (border/40) so footer reads as "appended"
          to this card, not a second card. Tight vertical padding — metadata
          role, not primary content. */}
      {footer && <div className="text-muted-foreground border-border/40 text-2xs border-t px-3.5 py-1.5">{footer}</div>}
    </div>
  );
}

/**
 * ToolActivityFooter — convenience layout for the standard split-aligned footer:
 *   [meta text]  ──────────────  [action buttons]
 *
 * Mirrors the header's "identity left / state-action right" split-alignment —
 * users scan left for "what state is it" and right for "what can I do". Both
 * slots are optional. When you need full control (e.g. centered single button
 * for HITL approval), pass plain ReactNode to ToolActivityCard's `footer` prop
 * directly instead of using this helper.
 */
export function ToolActivityFooter({ meta, actions }: { meta?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="min-w-0 truncate">{meta}</span>
      {actions && <span className="flex shrink-0 items-center gap-1">{actions}</span>}
    </div>
  );
}

/**
 * ToolActivityChip — small pill for the card's chip row. Domain components
 * pass localized label/value and an optional inline-style for a colored dot
 * (badge-like semantics, e.g., HR seniority HIGH = green dot).
 *
 * Why `dotStyle` (inline CSSProperties) not `dotColor` (className) — Tailwind
 * v4 dev cache intermittently fails to emit per-record-lookup color utilities
 * (`bg-success` / `bg-warning` etc.), so callers compute the style via the
 * `fieldDotStyle` helper in `kanban/colors.ts` and pass it through. See that
 * file for the full rationale.
 */
export function ToolActivityChip({
  label,
  value,
  dotStyle,
}: {
  label: string;
  value?: string;
  dotStyle?: CSSProperties;
}) {
  return (
    <span className="bg-muted text-muted-foreground text-2xs inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 leading-none font-medium">
      {dotStyle && <span className="size-1.5 rounded-full" style={dotStyle} aria-hidden />}
      <span className="text-muted-foreground/70">{label}</span>
      {value !== undefined && <span className="text-foreground/85">{value}</span>}
    </span>
  );
}
