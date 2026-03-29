import type { HTMLAttributes } from "react";

import { cn } from "@/lib/utils";

/**
 * Island — a floating content region on the bg-sidebar-nav surface.
 *
 * Provides consistent rounded corners and background.
 * By default uses bg-background; override via className (e.g. "bg-muted").
 */
export function Island({ className, children, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div className={cn("bg-background overflow-hidden rounded-md", className)} {...props}>
      {children}
    </div>
  );
}
