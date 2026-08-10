import { ChevronRight, List } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { Task } from "@aibuddy/common";

import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import {
  SidebarGroup,
  SidebarGroupContent,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/components/ui/sidebar";
import { Skeleton } from "@/components/ui/skeleton";
import { useRouter } from "@/context/router-context";

import { TaskItem } from "./task-item";

interface TaskListProps {
  pinnedTasks: Task[];
  otherTasks: Task[];
  allTasks: Task[];
  /** More tasks exist than are shown ⇒ render the "All tasks" link to the paginated page. */
  hasMore?: boolean;
  isLoading: boolean;
}

export function TaskList({ pinnedTasks, otherTasks, allTasks, hasMore, isLoading }: TaskListProps) {
  const { t } = useTranslation("task");
  const { pathname, Link } = useRouter();

  if (isLoading) {
    return (
      <SidebarGroup className="py-0">
        <SidebarGroupContent>
          <div className="flex flex-col gap-0.5 px-2">
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="flex h-8 items-center gap-2">
                <Skeleton className="h-4 w-4 shrink-0 rounded-full" />
                <Skeleton className="h-4 w-full" />
              </div>
            ))}
          </div>
        </SidebarGroupContent>
      </SidebarGroup>
    );
  }

  if (allTasks.length === 0) {
    return (
      <div className="text-muted-foreground/60 flex h-full items-center justify-center p-4 text-sm italic group-data-[collapsible=icon]:hidden">
        {t("noTasks")}
      </div>
    );
  }

  return (
    <>
      {/* Pinned tasks */}
      {pinnedTasks.length > 0 && (
        <Collapsible defaultOpen className="group/pinned">
          <SidebarGroup className="py-0">
            <div className="hover:bg-sidebar-accent hover:text-sidebar-accent-foreground relative flex h-8 items-center rounded-md px-2 group-data-[collapsible=icon]:hidden">
              <CollapsibleTrigger className="text-muted-foreground/80 flex flex-1 cursor-default items-center gap-1 text-xs font-bold tracking-wider uppercase">
                {t("pinned")}
                <ChevronRight className="size-3.5 shrink-0 transition-transform group-data-[state=open]/pinned:rotate-90" />
              </CollapsibleTrigger>
            </div>
            <CollapsibleContent>
              <SidebarGroupContent>
                <SidebarMenu className="gap-0.5">
                  {pinnedTasks.map((task) => (
                    <TaskItem key={task.id} task={task} />
                  ))}
                </SidebarMenu>
              </SidebarGroupContent>
            </CollapsibleContent>
          </SidebarGroup>
        </Collapsible>
      )}

      {/* Other tasks */}
      {otherTasks.length > 0 && (
        <SidebarGroup className="py-0">
          {pinnedTasks.length > 0 && (
            <div className="flex h-8 items-center px-2 group-data-[collapsible=icon]:hidden">
              <span className="text-muted-foreground/80 text-xs font-bold tracking-wider uppercase">{t("recent")}</span>
            </div>
          )}
          <SidebarGroupContent>
            <SidebarMenu className="gap-0.5">
              {otherTasks.map((task) => (
                <TaskItem key={task.id} task={task} />
              ))}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
      )}

      {/* All tasks — only when the sidebar window doesn't cover the full backlog. */}
      {hasMore && (
        <SidebarGroup className="py-0">
          <SidebarGroupContent>
            <SidebarMenu>
              <SidebarMenuItem>
                <SidebarMenuButton
                  asChild
                  size="sm"
                  isActive={pathname === "/tasks/all"}
                  tooltip={t("allTasks")}
                  className="text-muted-foreground"
                >
                  <Link to="/tasks/all">
                    <List className="size-4 shrink-0" />
                    <span className="flex-1 truncate">{t("allTasks")}</span>
                    <ChevronRight className="size-4 shrink-0" />
                  </Link>
                </SidebarMenuButton>
              </SidebarMenuItem>
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
      )}
    </>
  );
}
