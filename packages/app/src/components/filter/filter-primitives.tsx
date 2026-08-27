import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

/** i18n `t` — the filter kit is namespace-agnostic, so hosts pass their bound `t`. */
export type TFn = (key: string, opts?: Record<string, unknown>) => string;

/** A count-bearing row for enum "list" groups (function / source). */
export function FacetRow({
  on,
  label,
  count,
  onClick,
}: {
  on: boolean;
  label: string;
  count?: number;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "flex w-full cursor-pointer items-center justify-between py-1 text-sm transition-colors",
        on ? "text-primary font-medium" : "text-foreground hover:text-primary",
      )}
    >
      <span className="truncate">{label}</span>
      {typeof count === "number" ? (
        <span className="text-muted-foreground/70 font-mono text-xs tabular-nums">{count}</span>
      ) : null}
    </button>
  );
}

/** A pill toggle for chip-style groups (city / buckets / signal types). */
export function FilterChip({ on, onClick, children }: { on: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "cursor-pointer rounded-full border px-2.5 py-1 text-xs transition-colors",
        on
          ? "border-foreground bg-foreground text-background"
          : "border-border bg-card text-muted-foreground hover:border-foreground/25",
      )}
    >
      {children}
    </button>
  );
}
