import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

interface NavPanelHeaderProps {
  left?: ReactNode;
  right?: ReactNode;
  className?: string;
}

export function NavPanelHeader({ left, right, className }: NavPanelHeaderProps) {
  return (
    <header
      className={cn(
        "bg-background sticky top-0 z-10 flex h-[var(--layout-header-height)] shrink-0 items-center gap-2 px-5",
        className,
      )}
    >
      <div className="flex min-w-0 flex-1 items-center gap-2 overflow-hidden">{left}</div>
      {right ? <div className="flex shrink-0 items-center gap-1">{right}</div> : null}
    </header>
  );
}
