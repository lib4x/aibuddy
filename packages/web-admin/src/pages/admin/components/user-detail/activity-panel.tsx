import { useEffect, useState } from "react";
import dayjs from "dayjs";
import { Eye, RefreshCw } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Pagination } from "@aibuddy/app/components/pagination";
import { Button } from "@aibuddy/app/components/ui/button";
import { useRouter } from "@aibuddy/app/context/router-context";
import { useAdminUserActivitySummary } from "@aibuddy/web-admin/hooks/use-admin";

import { TaskStatusBadge } from "../task-status";
import { PanelLoadingCard } from "./panel-loading-card";

export function ActivityPanel({ userId }: { userId: string }) {
  const { t, i18n } = useTranslation("admin");
  const { navigate } = useRouter();
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const { data, isLoading, isFetching, error, refetch } = useAdminUserActivitySummary(userId, page, pageSize);
  const total = data?.tasks.total ?? 0;
  const tasks = data?.tasks.items ?? [];
  const number = (value: number) => value.toLocaleString(i18n.language);

  useEffect(() => {
    if (data && !isFetching && !error) {
      const lastPage = Math.max(1, Math.ceil(total / pageSize));
      if (page > lastPage) setPage(lastPage);
    }
  }, [data, isFetching, error, total, pageSize, page]);

  if (error)
    return (
      <div role="alert" className="card flex flex-col items-center gap-3 rounded-xl px-4 py-10">
        <p className="text-sm">{t("userDetail.activity.loadError")}</p>
        <Button variant="outline" size="sm" disabled={isFetching} onClick={() => void refetch()}>
          <RefreshCw className="size-3.5" />
          {t("users.retry")}
        </Button>
      </div>
    );
  if (isLoading || !data) return <PanelLoadingCard />;

  return (
    <div className="space-y-4" aria-busy={isFetching}>
      <div className="space-y-2">
        <p className="text-muted-foreground text-xs">{t("userDetail.activity.summaryScope")}</p>
        <div className="card divide-border/60 grid grid-cols-3 divide-x overflow-hidden rounded-xl">
          {(
            [
              ["tasks", data.counts.tasks],
              ["schedules", data.counts.schedules],
              ["chats", data.counts.chatsCreated],
            ] as const
          ).map(([key, value]) => (
            <div key={key} className="px-4 py-3">
              <p className="text-muted-foreground text-xs">{t(`userDetail.activity.counts.${key}`)}</p>
              <p className="mt-1 text-xl font-semibold tabular-nums">{number(value)}</p>
            </div>
          ))}
        </div>
      </div>
      <div className="card overflow-hidden rounded-xl">
        <div className="border-border/60 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b px-5 py-3">
          <h2 className="text-sm font-medium">{t("userDetail.activity.recentTasksTitle")}</h2>
          <p className="text-muted-foreground text-xs">{t("userDetail.activity.sortHint")}</p>
        </div>
        {tasks.length === 0 ? (
          <p className="text-muted-foreground px-5 py-6 text-center text-sm">{t("userDetail.activity.recentEmpty")}</p>
        ) : (
          <>
            <div
              aria-hidden="true"
              className="bg-muted text-muted-foreground border-border/60 hidden grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,0.6fr)_minmax(0,1.2fr)_auto] gap-5 border-b px-5 py-3 text-xs font-medium lg:grid"
            >
              <span>{t("userDetail.activity.task")}</span>
              <span>{t("userDetail.activity.status")}</span>
              <span className="text-right">{t("userDetail.activity.messageCount")}</span>
              <span>{t("userDetail.activity.lastMessage")}</span>
              <span className="w-20 text-right">{t("users.columnActions")}</span>
            </div>
            <ul className="divide-border/60 divide-y" aria-label={t("userDetail.activity.recentTasksTitle")}>
              {tasks.map((task) => (
                <li
                  key={task.id}
                  className="hover:bg-muted/30 grid grid-cols-2 items-center gap-x-5 gap-y-3 px-5 py-3 transition-colors lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,0.6fr)_minmax(0,1.2fr)_auto]"
                >
                  <div className="col-span-2 min-w-0 lg:col-span-1">
                    <p className="truncate text-sm font-medium" title={task.title ?? undefined}>
                      {task.title || t("userDetail.activity.untitled")}
                    </p>
                  </div>
                  <div>
                    <span className="sr-only">{t("userDetail.activity.status")}</span>
                    <TaskStatusBadge status={task.status} />
                  </div>
                  <div className="text-right">
                    <p className="text-muted-foreground mb-1 text-xs lg:sr-only">
                      {t("userDetail.activity.messageCount")}
                    </p>
                    <p className="text-sm tabular-nums">{number(task.messageCount)}</p>
                  </div>
                  <div>
                    <p className="text-muted-foreground mb-1 text-xs lg:sr-only">
                      {t("userDetail.activity.lastMessage")}
                    </p>
                    <p
                      className="text-muted-foreground text-xs tabular-nums"
                      title={task.lastMessageAt ? dayjs(task.lastMessageAt).format("YYYY-MM-DD HH:mm:ss") : undefined}
                    >
                      {task.lastMessageAt
                        ? dayjs(task.lastMessageAt).format("YYYY-MM-DD HH:mm")
                        : t("userDetail.activity.noMessages")}
                    </p>
                  </div>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="w-20 justify-self-end"
                    onClick={() => navigate("/admin/tasks/" + task.id)}
                    aria-label={t("userDetail.activity.viewTask", {
                      title: task.title || t("userDetail.activity.untitled"),
                    })}
                  >
                    <Eye className="size-3.5" />
                    {t("userDetail.activity.view")}
                  </Button>
                </li>
              ))}
            </ul>
          </>
        )}
        {total > 0 && (
          <div className="border-border/60 border-t px-5 py-3">
            <Pagination
              page={page}
              pageSize={pageSize}
              total={total}
              disabled={isFetching}
              onPageChange={setPage}
              onPageSizeChange={(size) => {
                setPageSize(size);
                setPage(1);
              }}
            />
          </div>
        )}
      </div>
    </div>
  );
}
