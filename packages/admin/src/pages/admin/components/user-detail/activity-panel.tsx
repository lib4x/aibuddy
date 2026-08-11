import { useState } from "react";
import dayjs from "dayjs";
import { useTranslation } from "react-i18next";

import { Card, CardContent, CardHeader, CardTitle } from "@aibuddy/app/components/ui/card";
import { cn } from "@aibuddy/app/lib/utils";
import { useAdminUserActivitySummary } from "@aibuddy/admin/hooks/use-admin";
import { ServerPagination } from "@aibuddy/app/components/server-pagination";

import { PanelLoadingCard } from "./panel-loading-card";

const DEFAULT_PAGE_SIZE = 10;

export function ActivityPanel({ userId }: { userId: string }) {
  const { t } = useTranslation("admin");
  const [tasksPage, setTasksPage] = useState(1);
  const [tasksPageSize, setTasksPageSize] = useState(DEFAULT_PAGE_SIZE);
  const { data, isLoading } = useAdminUserActivitySummary(userId, tasksPage, tasksPageSize);

  if (isLoading) return <PanelLoadingCard />;

  const counts = data?.counts;
  const taskData = data?.tasks;
  const tasks = taskData?.items ?? [];
  const tasksTotal = taskData?.total ?? 0;

  const handleTasksPageSizeChange = (s: number) => {
    setTasksPageSize(s);
    setTasksPage(1);
  };

  return (
    <div className="space-y-4">
      {/* Stat strip */}
      <div className="border-border grid grid-cols-3 divide-x overflow-hidden rounded-lg border">
        <StatCell value={counts?.tasks ?? 0} label={t("userDetail.activity.counts.tasks")} />
        <StatCell value={counts?.schedules ?? 0} label={t("userDetail.activity.counts.schedules")} />
        <StatCell value={counts?.chatsCreated ?? 0} label={t("userDetail.activity.counts.chats")} />
      </div>

      {/* Tasks list */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-sm font-semibold">{t("userDetail.activity.recentTasksTitle")}</CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          {tasks.length === 0 ? (
            <p className="text-muted-foreground px-6 py-8 text-center text-sm">
              {t("userDetail.activity.recentEmpty")}
            </p>
          ) : (
            <>
              <ul className="divide-border divide-y px-4">
                {tasks.map((task) => (
                  <li key={task.id} className="flex items-center gap-3 py-3">
                    <span
                      className={cn(
                        "mt-0.5 size-1.5 shrink-0 rounded-full",
                        task.isActive ? "bg-green-500" : "bg-muted-foreground/40",
                      )}
                    />
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <p className="truncate text-sm font-medium">
                        {task.title ?? t("userDetail.activity.untitled")}
                      </p>
                      <p className="text-muted-foreground text-xs">
                        {dayjs(task.lastMessageAt ?? task.createdAt).format("YYYY-MM-DD HH:mm")} ·{" "}
                        {t("userDetail.activity.messages", { count: task.messageCount })}
                      </p>
                    </div>
                  </li>
                ))}
              </ul>

              <div className="border-border border-t px-4 py-3">
                <ServerPagination
                  page={tasksPage}
                  pageSize={tasksPageSize}
                  total={tasksTotal}
                  onPageChange={setTasksPage}
                  onPageSizeChange={handleTasksPageSizeChange}
                />
              </div>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function StatCell({ value, label }: { value: number; label: string }) {
  return (
    <div className="px-6 py-4 text-center">
      <p className="text-2xl font-semibold tabular-nums">{value.toLocaleString()}</p>
      <p className="text-muted-foreground mt-0.5 text-xs">{label}</p>
    </div>
  );
}
