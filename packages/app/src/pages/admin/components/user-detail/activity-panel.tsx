import dayjs from "dayjs";
import { Calendar, MessageSquare, MessagesSquare } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useAdminUserActivitySummary } from "@/hooks/queries/use-admin";

import { PanelLoadingCard } from "./panel-loading-card";

export function ActivityPanel({ userId }: { userId: string }) {
  const { t } = useTranslation("admin");
  const { data, isLoading } = useAdminUserActivitySummary(userId);

  if (isLoading) return <PanelLoadingCard />;

  const counts = data?.counts;
  const recentTasks = data?.recentTasks ?? [];

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>{t("userDetail.activity.title")}</CardTitle>
          <CardDescription>{t("userDetail.activity.description")}</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <StatTile
              icon={<MessageSquare className="size-4" />}
              label={t("userDetail.activity.counts.tasks")}
              value={counts?.tasks ?? 0}
              hint={t("userDetail.activity.counts.tasksHint", { active: counts?.activeTasks ?? 0 })}
            />
            <StatTile
              icon={<Calendar className="size-4" />}
              label={t("userDetail.activity.counts.schedules")}
              value={counts?.schedules ?? 0}
              hint={t("userDetail.activity.counts.schedulesHint", { enabled: counts?.enabledSchedules ?? 0 })}
            />
            <StatTile
              icon={<MessagesSquare className="size-4" />}
              label={t("userDetail.activity.counts.chats")}
              value={counts?.chatsCreated ?? 0}
            />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">{t("userDetail.activity.recentTasksTitle")}</CardTitle>
        </CardHeader>
        <CardContent>
          {recentTasks.length === 0 ? (
            <p className="text-muted-foreground py-6 text-center text-sm">{t("userDetail.activity.recentEmpty")}</p>
          ) : (
            <ul className="divide-border divide-y">
              {recentTasks.map((task) => (
                <li key={task.id} className="flex items-center justify-between gap-4 py-3">
                  <div className="min-w-0 space-y-0.5">
                    <p className="truncate text-sm font-medium">{task.title ?? t("userDetail.activity.untitled")}</p>
                    <p className="text-muted-foreground text-xs">
                      {dayjs(task.lastMessageAt ?? task.createdAt).format("YYYY-MM-DD HH:mm")} ·{" "}
                      {t("userDetail.activity.messages", { count: task.messageCount })}
                    </p>
                  </div>
                  <Badge variant="secondary" className="text-2xs shrink-0">
                    {task.isActive ? t("userDetail.activity.active") : t("userDetail.activity.completed")}
                  </Badge>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function StatTile({
  icon,
  label,
  value,
  hint,
}: {
  icon: React.ReactNode;
  label: string;
  value: number;
  hint?: string;
}) {
  return (
    <div className="bg-muted/30 space-y-1 rounded-lg p-4">
      <div className="text-muted-foreground flex items-center gap-1.5 text-xs">
        {icon}
        <span>{label}</span>
      </div>
      <p className="text-2xl font-semibold tabular-nums">{value.toLocaleString()}</p>
      {hint && <p className="text-muted-foreground text-xs">{hint}</p>}
    </div>
  );
}
