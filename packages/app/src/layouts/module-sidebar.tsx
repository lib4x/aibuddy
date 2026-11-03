import type { ReactNode } from "react";

import { SidebarHeader } from "@/components/ui/sidebar";

interface ModuleSidebarProps {
  title: string;
  children: ReactNode;
}

/** Module context stays at the top; the navigation shell owns the exit control. */
export function ModuleSidebar({ title, children }: ModuleSidebarProps) {
  return (
    <div className="bg-sidebar text-sidebar-foreground flex h-full flex-col overflow-hidden">
      <SidebarHeader className="p-0">
        <div className="flex h-10 shrink-0 items-center gap-2 px-4">
          <span className="flex-1 truncate text-sm font-semibold">{title}</span>
        </div>
      </SidebarHeader>
      {children}
    </div>
  );
}
