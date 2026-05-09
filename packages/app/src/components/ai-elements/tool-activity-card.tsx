"use client";

import type { ReactNode } from "react";
import { Loader2, XCircle } from "lucide-react";

import type { ZapvolToolPart } from "@zapvol/common";

import { cn } from "@/lib/utils";

/**
 * ToolActivityCard — Tier 2 tool view primitive.
 *
 * Project-wide tool view tier system:
 *
 *   T1 — `ToolCompactRow`         → read-only zero-payload tools
 *                                    (view_skill, list-style ops, tool_search)
 *   T2 — `ToolActivityCard` (this)→ mutations / reads with payload
 *                                    (kanban CRUD, save_memory, recall_memory)
 *   T3 — tool-specific component  → HITL or multi-state long loops
 *                                    (ask_user_question, confirm, write_todos,
 *                                     spawn_team, draft_schedule)
 *
 * **Choose by signal density**: does the call have meaningful payload to show?
 *   - No  → T1 (single row)
 *   - Yes → T2 (this card: header band + body + optional chips)
 *   - Has special interaction (input / approval / live updates) → T3
 *
 * **Don't invent new visual patterns.** New tools must adopt one of the three
 * tiers — keeps the chat stream visually coherent across all tools.
 *
 * Layout:
 *
 *   ┌─ semantic-tinted header band ────────────────┐
 *   │  ▦  Action label                  ● state   │
 *   ├──────────────────────────────────────────────┤
 *   │ Primary subject (semibold)                   │
 *   │ Secondary muted line                         │
 *   │ [chip] [chip] [chip]                         │
 *   └──────────────────────────────────────────────┘
 */

export type ToolActivityTone = "neutral" | "primary" | "success" | "warning";

const tonePalette: Record<ToolActivityTone, { headerBg: string; headerFg: string; iconBg: string }> = {
  neutral: { headerBg: "bg-muted/60", headerFg: "text-muted-foreground", iconBg: "bg-background" },
  primary: { headerBg: "bg-primary/8", headerFg: "text-primary", iconBg: "bg-primary/15" },
  success: { headerBg: "bg-success/10", headerFg: "text-success", iconBg: "bg-success/20" },
  warning: { headerBg: "bg-warning/12", headerFg: "text-warning", iconBg: "bg-warning/20" },
};

interface ToolActivityCardProps {
  part: ZapvolToolPart;
  icon: ReactNode;
  /** Color tone for the header band + icon. Defaults to "primary". */
  tone?: ToolActivityTone;
  /** Action verb shown in the header (e.g., "New card", "Save memory"). */
  actionLabel: string;
  /** Subject of the action (e.g., card title, memory name). Bold text in body. */
  primary?: ReactNode;
  /** Muted context line under primary. */
  secondary?: ReactNode;
  /** Optional chip row at the bottom of the body. */
  pills?: ReactNode;
}

export function ToolActivityCard({
  part,
  icon,
  tone = "primary",
  actionLabel,
  primary,
  secondary,
  pills,
}: ToolActivityCardProps) {
  const isLoading = part.state === "input-streaming" || part.state === "input-available";
  const isError = part.state === "output-error" || part.state === "output-denied";
  const palette = tonePalette[tone];
  const showBody = !!primary || !!secondary || !!pills;

  return (
    <div
      className={cn(
        "bg-card border-border/70 w-full overflow-hidden rounded-xl border shadow-xs",
        isError && "border-destructive/30",
      )}
    >
      <div
        className={cn(
          "border-border/60 flex items-center gap-2 border-b px-3 py-1.5",
          isError ? "bg-destructive/8" : palette.headerBg,
        )}
      >
        <span
          className={cn(
            "flex size-5 shrink-0 items-center justify-center rounded-md",
            isError ? "bg-destructive/20 text-destructive" : palette.iconBg,
            !isError && palette.headerFg,
          )}
        >
          {isError ? <XCircle className="size-3.5" /> : icon}
        </span>
        <span className={cn("flex-1 truncate text-xs font-medium", isError ? "text-destructive" : palette.headerFg)}>
          {actionLabel}
        </span>
        <StateDot isLoading={isLoading} isError={isError} />
      </div>

      {showBody && (
        <div className="space-y-1 px-3.5 py-2.5">
          {primary && (
            <p
              className={cn(
                "text-foreground truncate text-sm font-semibold leading-snug",
                isError && "text-destructive",
              )}
            >
              {primary}
            </p>
          )}
          {secondary && <p className="text-muted-foreground truncate text-xs leading-snug">{secondary}</p>}
          {pills && <div className="flex flex-wrap items-center gap-1 pt-1">{pills}</div>}
        </div>
      )}
    </div>
  );
}

function StateDot({ isLoading, isError }: { isLoading: boolean; isError: boolean }) {
  if (isError) return <span className="bg-destructive size-1.5 rounded-full" aria-label="error" />;
  if (isLoading) return <Loader2 className="text-muted-foreground/70 size-3 animate-spin" />;
  return <span className="bg-success/70 size-1.5 rounded-full" aria-label="done" />;
}

/**
 * ToolActivityChip — small pill for the card's chip row. Domain components
 * pass localized label/value and an optional colored dot for badge-like
 * semantics (e.g., HR seniority HIGH = green dot).
 */
export function ToolActivityChip({
  label,
  value,
  dotColor,
}: {
  label: string;
  value?: string;
  dotColor?: string;
}) {
  return (
    <span className="bg-muted text-muted-foreground inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-medium leading-none">
      {dotColor && <span className={cn("size-1.5 rounded-full", dotColor)} aria-hidden />}
      <span className="text-muted-foreground/70">{label}</span>
      {value !== undefined && <span className="text-foreground/85">{value}</span>}
    </span>
  );
}
