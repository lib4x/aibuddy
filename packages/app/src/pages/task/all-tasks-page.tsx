import { useEffect, useMemo, useState } from "react";
import { CalendarClock, ChevronRight, Clock, ClockAlert, ListTodo, Loader2, Pin, Plus } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { Task } from "@aibuddy/common";

import { formatRelativeTime } from "@/lib/relative-time";
import { cn } from "@/lib/utils";
import { NavPanelHeader } from "@/components/layout/nav-panel-header";
import { Button } from "@/components/ui/button";
import { Empty, EmptyContent, EmptyDescription, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { ScrollAreaShadow } from "@/components/ui/scroll-area-shadow";
import { Skeleton } from "@/components/ui/skeleton";
import { useRouter } from "@/context/router-context";
import { useTaskList } from "@/hooks/queries/use-task";

import { DEFAULT_PAGE_SIZE, ServerPagination } from "../admin/components/server-pagination";

function Dot() {
  return <span className="text-muted-foreground/40 select-none">·</span>;
}

/** Leading icon reflects live activity, not pin state — pins get their own badge by the title. */
function TaskLeadingIcon({ task }: { task: Task }) {
  if (task.awaitingUserInputAt) return <ClockAlert className="size-4 shrink-0 text-amber-600 dark:text-amber-400" />;
  if (task.isRunning) return <Loader2 className="text-primary size-4 shrink-0 animate-spin" />;
  if (task.scheduleId) return <CalendarClock className="text-muted-foreground size-4 shrink-0" />;
  return <Clock className="text-muted-foreground/70 size-4 shrink-0" />;
}

function TaskRow({ task, onOpen }: { task: Task; onOpen: () => void }) {
  const { t, i18n } = useTranslation("task");

  const status = task.awaitingUserInputAt
    ? { label: t("awaitingInput"), className: "text-amber-600 dark:text-amber-400" }
    : task.isRunning
      ? { label: t("running"), className: "text-primary" }
      : null;

  return (
    <button
      type="button"
      onClick={onOpen}
      className="group hover:bg-muted/40 flex h-10 w-full cursor-pointer items-center gap-3 rounded-md px-2 text-left transition-colors"
    >
      <TaskLeadingIcon task={task} />

      <span className={cn("truncate text-sm font-medium", !task.title && "text-muted-foreground italic")}>
        {task.title || t("untitled")}
      </span>
      {task.isPinned && <Pin className="text-muted-foreground/70 size-3 shrink-0" aria-label={t("pinned")} />}

      {/* Right-aligned metadata, single line. */}
      <div className="text-muted-foreground ml-auto flex shrink-0 items-center gap-2 text-xs">
        {status && <span className={cn("font-medium", status.className)}>{status.label}</span>}
        {status && <Dot />}
        <span className="tabular-nums">{t("messages", { count: task.messageCount })}</span>
        <Dot />
        <span className="tabular-nums">{formatRelativeTime(task.updatedAt, i18n.language)}</span>
      </div>

      <ChevronRight className="text-muted-foreground/40 size-4 shrink-0 transition-transform group-hover:translate-x-0.5" />
    </button>
  );
}

export function AllTasksPage() {
  const { t } = useTranslation("task");
  const { navigate } = useRouter();

  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<number>(DEFAULT_PAGE_SIZE);

  const query = useMemo(() => ({ limit: pageSize, offset: (page - 1) * pageSize }), [page, pageSize]);
  const { data, isLoading } = useTaskList(query);

  const tasks = data?.items ?? [];
  const total = data?.total ?? 0;
  const pageCount = Math.max(1, Math.ceil(total / pageSize));

  // Snap back into range if the backlog shrank under us (e.g. a task deleted
  // from the sidebar while a later page is open) — otherwise offset lands past
  // the end and the page reads empty despite tasks existing. Guard on `data`:
  // during a page switch the query briefly has no cache (total reads 0,
  // pageCount collapses to 1), and clamping on that transient state would
  // bounce every navigation straight back to page 1.
  useEffect(() => {
    if (data && page > pageCount) setPage(pageCount);
  }, [data, page, pageCount]);

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      <NavPanelHeader
        left={
          <div className="flex items-baseline gap-2">
            <h1 className="text-sm font-semibold">{t("allTasks")}</h1>
            {total > 0 && <span className="text-muted-foreground text-xs tabular-nums">{total}</span>}
          </div>
        }
        right={
          <Button size="sm" onClick={() => navigate("/tasks")}>
            <Plus />
            {t("newTask")}
          </Button>
        }
      />

      <ScrollAreaShadow className="flex-1">
        <div className="mx-auto max-w-3xl p-6">
          <p className="text-muted-foreground mb-4 text-sm">{t("allTasksDescription")}</p>

          {/* Skeleton also covers the transient out-of-range state (total>0 but
              this page is empty) while the clamp effect refetches a valid page. */}
          {isLoading || (total > 0 && tasks.length === 0) ? (
            <div className="flex flex-col gap-0.5">
              {Array.from({ length: 10 }).map((_, i) => (
                <div key={i} className="flex h-10 items-center gap-3 px-2">
                  <Skeleton className="size-4 shrink-0 rounded-full" />
                  <Skeleton className="h-3.5 w-1/3" />
                  <Skeleton className="ml-auto h-3 w-20 shrink-0" />
                </div>
              ))}
            </div>
          ) : total === 0 ? (
            <Empty className="py-16">
              <EmptyMedia variant="icon">
                <ListTodo />
              </EmptyMedia>
              <EmptyTitle>{t("noTasks")}</EmptyTitle>
              <EmptyDescription>{t("allTasksEmptyHint")}</EmptyDescription>
              <EmptyContent>
                <Button onClick={() => navigate("/tasks")}>
                  <Plus />
                  {t("newTask")}
                </Button>
              </EmptyContent>
            </Empty>
          ) : (
            <div className="flex flex-col gap-0.5">
              {tasks.map((task) => (
                <TaskRow key={task.id} task={task} onOpen={() => navigate(`/tasks/${task.id}`)} />
              ))}
            </div>
          )}

          {total > 0 && (
            <div className="mt-5">
              <ServerPagination
                page={page}
                pageSize={pageSize}
                total={total}
                onPageChange={setPage}
                onPageSizeChange={(s) => {
                  setPageSize(s);
                  setPage(1);
                }}
              />
            </div>
          )}
        </div>
      </ScrollAreaShadow>
    </div>
  );
}
