import type { ReactNode } from "react";

import { SidebarHeader, SidebarTrigger } from "@/components/ui/sidebar";

interface ModuleSidebarProps {
  title: string;
  children: ReactNode;
}

/**
 * Shared shell for all module sidebars.
 *
 * Provides: outer flex-col container + header (title + collapse trigger).
 * Callers compose the body using SidebarContent / SidebarFooter directly.
 */
export function ModuleSidebar({ title, children }: ModuleSidebarProps) {
  return (
    <div className="bg-sidebar text-sidebar-foreground flex h-full flex-col overflow-hidden">
      <SidebarHeader className="p-0">
        <div className="flex h-14 shrink-0 items-center gap-2 px-4 group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:px-0">
          <span className="flex-1 text-sm font-semibold group-data-[collapsible=icon]:hidden">{title}</span>
          <SidebarTrigger className="text-muted-foreground size-7 shrink-0 group-data-[collapsible=icon]:ml-0" />
        </div>
      </SidebarHeader>
      {children}
    </div>
  );
}
