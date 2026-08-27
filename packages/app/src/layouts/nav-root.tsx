import type { LucideIcon } from "lucide-react";
import {
  CalendarClock,
  CalendarDays,
  ChevronRight,
  GalleryVertical,
  PackageCheck,
  SquarePlus,
  Users,
} from "lucide-react";
import { useTranslation } from "react-i18next";

import {
  SidebarContent,
  SidebarGroup,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarSeparator,
} from "@/components/ui/sidebar";
import { useRouter } from "@/context/router-context";
import { useSidebarTasks } from "@/hooks/queries/use-task";
import { TaskList } from "@/pages/task/components/task-list";

import type { DrillModule } from "./nav-sidebar";

/**
 * Root nav panel — the default sidebar surface.
 *
 * Composition mirrors the agreed model:
 *   - "New task" pinned at top (Tasks module quick-create; root only).
 *   - Module entries: direct items (schedules / calendar) navigate; drill
 *     items (agents / toolkit) replace the panel via `onDrill`.
 *   - Task list below — the Tasks module is the home surface, so its list
 *     lives at root rather than behind a drill.
 */

export type RootItem =
  | { kind: "direct"; id: string; icon: LucideIcon; href: string }
  | { kind: "drill"; id: string; icon: LucideIcon; module: DrillModule; href: string; prefix: string };

// Ordering rationale: create action first, then the two agent workspaces (both
// drills, kept adjacent), then the two time surfaces (schedules + calendar), then
// outputs. Schedules is a lower-frequency setup surface, so it sits with calendar
// rather than up between the workspaces.
export const ROOT_ITEMS: RootItem[] = [
  { kind: "direct", id: "newTask", icon: SquarePlus, href: "/tasks" },
  // 核心业务 —— agent-native 主战场。像对话一样 drill 进二级菜单。
  {
    kind: "drill",
    id: "workbench",
    icon: GalleryVertical,
    module: "workbench",
    href: "/workbench",
    prefix: "/workbench",
  },
  { kind: "drill", id: "chats", icon: Users, module: "chats", href: "/teams", prefix: "/teams" },
  // 时间面 —— 定时任务与日历相邻。
  { kind: "direct", id: "schedules", icon: CalendarClock, href: "/schedules" },
  { kind: "direct", id: "calendar", icon: CalendarDays, href: "/calendar" },
  { kind: "direct", id: "deliverables", icon: PackageCheck, href: "/deliverables" },
];

export function NavRoot({ onDrill }: { onDrill: (module: DrillModule, href: string) => void }) {
  const { t } = useTranslation("menu");
  const { pathname, Link } = useRouter();
  const { tasks, pinnedTasks, otherTasks, hasMore, isLoading } = useSidebarTasks();

  return (
    <div className="bg-sidebar text-sidebar-foreground flex h-full flex-col overflow-hidden">
      {/* Fixed module entries — 新建任务 → 工具 stay pinned, they never scroll
          with the task list below. */}
      <SidebarGroup className="py-1">
        <SidebarMenu className="gap-0.5">
          {ROOT_ITEMS.map((item) => {
            const Icon = item.icon;
            const label = t(item.id);
            if (item.kind === "drill") {
              const active = pathname.startsWith(item.prefix);
              return (
                <SidebarMenuItem key={item.id}>
                  <SidebarMenuButton isActive={active} onClick={() => onDrill(item.module, item.href)} tooltip={label}>
                    <Icon className="size-4 shrink-0" />
                    <span className="flex-1 truncate">{label}</span>
                    <ChevronRight className="text-muted-foreground size-4 shrink-0" />
                  </SidebarMenuButton>
                </SidebarMenuItem>
              );
            }
            // /tasks is the new-task entry — match exactly so it isn't kept
            // highlighted while viewing a specific task (/tasks/:id).
            const active = item.href === "/tasks" ? pathname === "/tasks" : pathname.startsWith(item.href);
            return (
              <SidebarMenuItem key={item.id}>
                <SidebarMenuButton asChild isActive={active} tooltip={label}>
                  <Link to={item.href}>
                    <Icon className="size-4 shrink-0" />
                    <span>{label}</span>
                  </Link>
                </SidebarMenuButton>
              </SidebarMenuItem>
            );
          })}
        </SidebarMenu>
      </SidebarGroup>

      <SidebarSeparator className="my-1" />

      {/* Only the task list scrolls. */}
      <SidebarContent className="gap-0">
        <TaskList
          pinnedTasks={pinnedTasks}
          otherTasks={otherTasks}
          allTasks={tasks}
          hasMore={hasMore}
          isLoading={isLoading}
        />
      </SidebarContent>
    </div>
  );
}
