import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

export interface SegmentedControlOption<T extends string> {
  value: T;
  label?: string;
  icon?: ReactNode;
  /** Optional trailing count/badge (e.g. per-filter totals). Renders `0` too. */
  badge?: ReactNode;
}

interface SegmentedControlProps<T extends string> {
  value: T;
  onChange: (value: T) => void;
  options: SegmentedControlOption<T>[];
  size?: "sm" | "default";
  className?: string;
}

export function SegmentedControl<T extends string>({
  value,
  onChange,
  options,
  size = "default",
  className,
}: SegmentedControlProps<T>) {
  return (
    <div
      className={cn(
        "bg-secondary flex rounded-md",
        size === "sm" ? "gap-0.5 p-0.5 text-xs" : "gap-1 p-1 text-xs",
        className,
      )}
    >
      {options.map((opt) => (
        <button
          key={opt.value}
          type="button"
          onClick={() => onChange(opt.value)}
          className={cn(
            "shrink-0 cursor-pointer rounded-sm whitespace-nowrap transition-colors",
            size === "sm" ? "px-2 py-0.5" : "px-2.5 py-1",
            opt.icon && !opt.label && (size === "sm" ? "p-1" : "p-1.5"),
            "font-medium",
            value === opt.value
              ? "bg-popover text-popover-foreground shadow-sm"
              : "text-muted-foreground hover:text-foreground",
          )}
        >
          {opt.icon && !opt.label && opt.badge === undefined ? (
            opt.icon
          ) : (
            <span className="flex items-center gap-1.5">
              {opt.icon}
              {opt.label}
              {opt.badge !== undefined && (
                <span className="bg-muted-foreground/20 text-2xs rounded px-1 tabular-nums">{opt.badge}</span>
              )}
            </span>
          )}
        </button>
      ))}
    </div>
  );
}
