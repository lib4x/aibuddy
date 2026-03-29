import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

import { NavGlobalActions } from "./nav-global-actions";

interface NavPanelHeaderProps {
  left?: ReactNode;
  right?: ReactNode;
  className?: string;
}

export function NavPanelHeader({ left, right, className }: NavPanelHeaderProps) {
  return (
    <header className={cn("bg-background sticky top-0 z-10 flex h-14 shrink-0 items-center gap-2 px-6", className)}>
      <div className="flex min-w-0 flex-1 items-center gap-2 overflow-hidden">{left}</div>
      <div className="flex shrink-0 items-center gap-0.5">
        {right}
        <NavGlobalActions />
      </div>
    </header>
  );
}
