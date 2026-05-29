import { useMemo } from "react";

import { Sidebar, SidebarProvider } from "@/components/ui/sidebar";
import { usePlatform } from "@/context/platform-context";
import { useRouter } from "@/context/router-context";
import { KanbanSidebar } from "@/pages/kanban/components/kanban-sidebar";
import { ConnectedTaskSidebar } from "@/pages/task/components/connected-task-sidebar";
import { getModuleByPathname, isPlatformVisible, type NavModule } from "@/route-config";

import { AdminSidebar } from "./admin-sidebar";
import { AnalyticsSidebar } from "./analytics-sidebar";
import { ChatSidebar } from "./chat-sidebar";
import { SettingSidebar } from "./setting-sidebar";
import { StorageSidebar } from "./storage-sidebar";
import { ToolkitSidebar } from "./toolkit-sidebar";

export function NavSecondary() {
  const { pathname } = useRouter();
  const platform = usePlatform();
  const activeModule = useMemo(() => getModuleByPathname(pathname), [pathname]);

  const moduleId = activeModule?.id as NavModule | undefined;

  if (!moduleId || !isPlatformVisible(activeModule?.platform, platform)) return null;

  // The calendar module owns its own L2 sidebar inside the page so that the
  // mini month picker can share controls state with the main grid.
  if (moduleId === "calendar") return null;

  return (
    <div className="flex shrink-0 overflow-hidden">
      <SidebarProvider defaultOpen asContext>
        <Sidebar collapsible="icon" embedded>
          {moduleId === "ai" && <ConnectedTaskSidebar />}
          {moduleId === "chats" && <ChatSidebar />}
          {moduleId === "kanban" && <KanbanSidebar />}
          {moduleId === "toolkit" && <ToolkitSidebar />}
          {moduleId === "storage" && <StorageSidebar />}
          {moduleId === "analytics" && <AnalyticsSidebar />}
          {moduleId === "admin" && <AdminSidebar />}
          {moduleId === "settings" && <SettingSidebar />}
        </Sidebar>
      </SidebarProvider>
    </div>
  );
}
