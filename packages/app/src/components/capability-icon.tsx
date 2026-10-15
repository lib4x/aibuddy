import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

/** Neutral icon tile shared by Agent capability lists and detail headers. */
export function CapabilityIcon({ children, detail = false }: { children: ReactNode; detail?: boolean }) {
  return (
    <span
      className={cn(
        "bg-background text-foreground/80 ring-border/60 dark:bg-muted/40 flex shrink-0 items-center justify-center overflow-hidden rounded-md ring-1 ring-inset",
        detail ? "size-12" : "size-10",
      )}
    >
      {children}
    </span>
  );
}
