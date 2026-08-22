"use client";

import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

/**
 * Shared body primitives for T2 tool cards that render their result/payload
 * as a 2-column grid plus a right-aligned summary line.
 *
 * Used by:
 *   - search-family (tavily / exa_*) — result cells (icon + title)
 *   - workbench — company / candidate cells (label + value, or icon + name)
 *
 * Layout:
 *
 *   ┌── grid 2-col ──────────────┐
 *   │ [cell]        [cell]       │
 *   │ [cell]        [cell]       │
 *   └────────────────────────────┘
 *                     summary →
 */

export function ToolGridCell({
  icon,
  title,
  flat = false,
}: {
  icon?: ReactNode;
  title: ReactNode;
  /**
   * Drop the cell background. Use for fs path / grep / glob cells where each
   * item is a string (file path / line) and the bg makes it look like an
   * inflated button. Keep default (bg) for entity cells (search results,
   * memory items, workbench entities) that benefit from visual containment.
   */
  flat?: boolean;
}) {
  return (
    <div className={cn("flex min-w-0 items-center gap-1.5", flat ? "py-0.5" : "bg-muted/40 rounded-md px-2 py-1.5")}>
      {icon && <span className="shrink-0">{icon}</span>}
      <span className="text-foreground min-w-0 flex-1 truncate text-xs leading-snug">{title}</span>
    </div>
  );
}

export function ToolGridBody({
  cells,
  summary,
  className,
}: {
  cells: ReactNode;
  summary?: ReactNode;
  className?: string;
}) {
  return (
    <div className={className}>
      <div className="grid grid-cols-2 gap-1.5">{cells}</div>
      {summary && <p className="text-muted-foreground/70 text-2xs mt-2 text-right leading-snug">{summary}</p>}
    </div>
  );
}
