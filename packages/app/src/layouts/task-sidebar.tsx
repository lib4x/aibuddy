import { useMemo } from "react";
import type { LucideIcon } from "lucide-react";
import { Calendar, EllipsisVertical, FileEdit, Files, Folder, MessageSquareText } from "lucide-react";
import { useTranslation } from "react-i18next";

import { cn } from "@/lib/utils";
import {
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarSeparator,
} from "@/components/ui/sidebar";
import { useRouter } from "@/context/router-context";
import { ModuleSidebar } from "@/layouts/module-sidebar";

type TaskSidebarView = "tasks" | "projects" | "artifacts";

const VIEW_TABS: Array<{ view: TaskSidebarView; icon: LucideIcon; i18nKey: string; href: string }> = [
  { view: "tasks", icon: FileEdit, i18nKey: "sidebar.tasks", href: "/tasks" },
  { view: "projects", icon: Folder, i18nKey: "sidebar.projects", href: "/projects" },
  { view: "artifacts", icon: Files, i18nKey: "sidebar.artifacts", href: "/artifacts" },
];

function resolveView(pathname: string): TaskSidebarView {
  if (pathname.startsWith("/projects")) return "projects";
  if (pathname.startsWith("/artifacts")) return "artifacts";
  return "tasks";
}

export interface TaskSidebarProps {
  tasks?: Array<{ id: string; title: string; isPinned: boolean }>;
  isLoading?: boolean;
  taskListRenderer?: React.ReactNode;
}

export function TaskSidebar({ tasks = [], isLoading = false, taskListRenderer }: TaskSidebarProps) {
  const { t } = useTranslation("task");
  const { pathname, navigate } = useRouter();
  const activeView = useMemo(() => resolveView(pathname), [pathname]);

  return (
    <ModuleSidebar title={t(VIEW_TABS.find((tab) => tab.view === activeView)?.i18nKey ?? "sidebar.tasks")}>
      <SidebarContent className="pt-1">
        {activeView === "tasks" && (
          <>
            <SidebarGroup className="py-1">
              <SidebarMenu>
                <SidebarMenuItem>
                  <SidebarMenuButton
                    onClick={() => navigate("/tasks")}
                    tooltip={t("newTask")}
                    isActive={pathname === "/tasks" || pathname === "/"}
                  >
                    <FileEdit className="size-4 shrink-0" />
                    <span>{t("newTask")}</span>
                  </SidebarMenuButton>
                </SidebarMenuItem>
                <SidebarMenuItem>
                  <SidebarMenuButton
                    onClick={() => navigate("/schedules")}
                    tooltip={t("sidebar.schedules")}
                    isActive={pathname.startsWith("/schedules")}
                  >
                    <Calendar className="size-4 shrink-0" />
                    <span>{t("sidebar.schedules")}</span>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              </SidebarMenu>
            </SidebarGroup>
            <SidebarSeparator className="my-2" />
            {taskListRenderer ?? <DefaultTaskList tasks={tasks} isLoading={isLoading} />}
          </>
        )}

        {activeView !== "tasks" && (
          <SidebarGroup className="py-1">
            <SidebarGroupContent>
              <SidebarMenu className="gap-0">
                <SidebarMenuItem>
                  <SidebarMenuButton size="sm" disabled className="text-muted-foreground/60 italic">
                    <span>{t("sidebar.comingSoon")}</span>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        )}
      </SidebarContent>

      <SidebarFooter className="p-0 group-data-[collapsible=icon]:hidden">
        <div className="bg-secondary mx-2 mb-2 flex rounded-lg p-1">
          {VIEW_TABS.map((tab) => (
            <button
              key={tab.view}
              onClick={() => navigate(tab.href)}
              className={cn(
                "flex flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-md px-2 py-1.5 text-xs font-medium transition-all",
                activeView === tab.view
                  ? "bg-popover text-popover-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground",
              )}
              title={t(tab.i18nKey)}
            >
              <tab.icon className="size-3.5" />
              <span>{t(tab.i18nKey)}</span>
            </button>
          ))}
        </div>
      </SidebarFooter>
    </ModuleSidebar>
  );
}

function DefaultTaskList({
  tasks,
  isLoading,
}: {
  tasks: Array<{ id: string; title: string; isPinned: boolean }>;
  isLoading: boolean;
}) {
  const { pathname, navigate } = useRouter();
  const currentTaskId = pathname.match(/\/tasks\/(.+)/)?.[1];
  const pinnedTasks = tasks.filter((t) => t.isPinned);
  const otherTasks = tasks.filter((t) => !t.isPinned);

  if (isLoading) {
    return (
      <SidebarGroup className="py-1">
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton size="sm" disabled>
              <EllipsisVertical className="size-4 shrink-0 animate-pulse" />
              <span className="text-muted-foreground">Loading...</span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarGroup>
    );
  }

  if (tasks.length === 0) {
    return (
      <SidebarGroup className="py-1">
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton size="sm" disabled className="text-muted-foreground/60 italic">
              <span>No tasks yet</span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarGroup>
    );
  }

  return (
    <>
      {pinnedTasks.length > 0 && (
        <TaskGroup
          label="Pinned"
          tasks={pinnedTasks}
          currentTaskId={currentTaskId}
          onSelect={(id) => navigate(`/tasks/${id}`)}
        />
      )}
      {otherTasks.length > 0 && (
        <TaskGroup
          label="Recent"
          tasks={otherTasks}
          currentTaskId={currentTaskId}
          onSelect={(id) => navigate(`/tasks/${id}`)}
        />
      )}
    </>
  );
}

function TaskGroup({
  label,
  tasks,
  currentTaskId,
  onSelect,
}: {
  label: string;
  tasks: Array<{ id: string; title: string | null }>;
  currentTaskId?: string;
  onSelect: (id: string) => void;
}) {
  const { t } = useTranslation("task");
  return (
    <SidebarGroup className="py-1">
      <div className="text-muted-foreground px-4 pb-1 text-[10px] font-medium tracking-wider uppercase">{label}</div>
      <SidebarGroupContent>
        <SidebarMenu className="gap-0">
          {tasks.map((task) => (
            <SidebarMenuItem key={task.id}>
              <SidebarMenuButton size="sm" isActive={task.id === currentTaskId} onClick={() => onSelect(task.id)}>
                <MessageSquareText className="size-3.5 shrink-0 opacity-50" />
                <span className="truncate">{task.title || t("untitled")}</span>
              </SidebarMenuButton>
            </SidebarMenuItem>
          ))}
        </SidebarMenu>
      </SidebarGroupContent>
    </SidebarGroup>
  );
}
