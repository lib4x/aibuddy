"use client";

import type { ReactNode } from "react";
import { Loader2, XCircle } from "lucide-react";

import type { ZapvolToolPart } from "@zapvol/common";

import { cn } from "@/lib/utils";

/**
 * ToolCompactRow — Tier 1 tool view primitive.
 *
 * Single-row layout: icon + primary text + optional muted secondary.
 *
 * For read-only zero-payload tools where the user only needs to see "agent
 * called X with Y" (view_skill, list-style ops, tool_search). State (loading
 * / done / error) is conveyed via the icon swap; no separate state badge.
 *
 * See `tool-activity-card.tsx` for the tier system documentation.
 */

interface ToolCompactRowProps {
  part: ZapvolToolPart;
  /** Action icon (replaced by Loader2 while loading, XCircle on error). */
  icon: ReactNode;
  /** Primary content (e.g., "Loaded hr-talent-mapping", "Searched for 'X'"). */
  primary: ReactNode;
  /** Optional secondary muted line, separated by a middle dot. */
  secondary?: ReactNode;
  /** Tailwind color class for the action icon when state is "done". */
  iconColor?: string;
}

export function ToolCompactRow({ part, icon, primary, secondary, iconColor }: ToolCompactRowProps) {
  const isLoading = part.state === "input-streaming" || part.state === "input-available";
  const isError = part.state === "output-error" || part.state === "output-denied";

  return (
    <div className="flex items-center gap-1.5 py-0.5 text-xs">
      <span
        className={cn(
          "shrink-0 transition-colors",
          isError ? "text-destructive" : isLoading ? "text-muted-foreground/60" : iconColor ?? "text-muted-foreground",
        )}
      >
        {isError ? (
          <XCircle className="size-3" />
        ) : isLoading ? (
          <Loader2 className="size-3 animate-spin" />
        ) : (
          icon
        )}
      </span>
      <span className={cn("min-w-0 truncate", isError ? "text-destructive" : "text-foreground")}>{primary}</span>
      {secondary && <span className="text-muted-foreground/70 truncate">· {secondary}</span>}
    </div>
  );
}
