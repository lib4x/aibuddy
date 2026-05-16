"use client";

import type { ReactNode } from "react";
import { ChevronRight, XCircle } from "lucide-react";

import type { ZapvolToolPart } from "@zapvol/common";

import { cn, getToolPhase } from "@/lib/utils";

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
}

export function ToolCompactRow({ part, icon, primary, secondary, iconColor }: ToolCompactRowProps) {
  const { isLoading, isError } = getToolPhase(part.state);

  return (
    <div
      className={cn(
        // inline-flex + max-w-full：宽度跟内容走（短内容窄、长内容到父宽截断）。
        // 解决 w-full 时 chevron 被 ml-auto 推到几百 px 外、affordance 失效的问题，
        // 也让连续 T1 在 chat 流里读起来像"动作动词流"而不是"等宽条状物堆叠"。
        //
        // py-2：32px 总高，跟 T2 header (py-2) 严格对齐——单独的 T1 视觉上等于
        // 一个"没装 body 的 T2 卡片的 header"。tier 升级是纯加法。
        "inline-flex max-w-full items-center gap-2 rounded-md px-2.5 py-2",
        isError ? "bg-destructive/10" : "bg-sidebar",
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
      {isLoading && typeof primary === "string" ? (
        <Shimmer as="span" className="min-w-0 truncate text-xs font-medium">
          {primary}
        </Shimmer>
      ) : (
        <span
          className={cn("min-w-0 truncate text-xs font-medium", isError ? "text-destructive" : "text-foreground/85")}
        >
          {primary}
        </span>
      )}
      {secondary && <span className="text-muted-foreground/70 min-w-0 truncate text-xs">· {secondary}</span>}
      {/* "可展开" affordance：仅在 group/tool 父级存在时显形（clickable tools） */}
      <ChevronRight
        className="text-muted-foreground/40 ml-auto hidden size-3.5 shrink-0 [.group\/tool_&]:block"
        aria-hidden
      />
    </div>
  );
}
