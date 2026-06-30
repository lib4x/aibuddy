import type { LucideIcon } from "lucide-react";
import { BrainCircuit, CalendarClock, Clock, ShieldCheck, User } from "lucide-react";
import { useTranslation } from "react-i18next";

import { cn } from "@/lib/utils";
import { useRouter } from "@/context/router-context";
import type { AdminTaskDetail } from "@/contracts/admin.contract";

import { formatDateTime } from "../task-format";
import { TaskStatusBadge, TaskStatusDot } from "../task-status";

function MetaItem({ icon: Icon, children }: { icon: LucideIcon; children: React.ReactNode }) {
  return (
    <span className="text-muted-foreground inline-flex items-center gap-1.5">
      <Icon className="size-3.5 shrink-0" />
      {children}
    </span>
  );
}

export function TaskHero({ task }: { task: AdminTaskDetail }) {
  const { t, i18n } = useTranslation("admin");
  const { Link } = useRouter();

  return (
    <div className="border-border bg-card rounded-xl border p-5">
      <div className="flex items-start gap-3">
        {/* h-7 matches the text-lg title's line-height (1.75rem) so the dot —
            and its running ping ring — centers against the title's first line. */}
        <div className="flex h-7 items-center">
          <TaskStatusDot status={task.status} />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className={cn("truncate text-lg font-semibold", !task.title && "text-muted-foreground italic")}>
              {task.title || t("tasks.untitled")}
            </h1>
            <TaskStatusBadge status={task.status} />
          </div>

          <div className="mt-2.5 flex flex-wrap gap-x-4 gap-y-1.5 text-xs">
            <MetaItem icon={User}>
              {task.user ? (
                <Link
                  to={`/admin/users/${task.user.id}`}
                  className="hover:text-foreground underline-offset-2 hover:underline"
                >
                  {task.user.email}
                </Link>
              ) : (
                "—"
              )}
            </MetaItem>
            <MetaItem icon={BrainCircuit}>{task.modelSlug ?? "—"}</MetaItem>
            <MetaItem icon={ShieldCheck}>{t(`tasks.approval.${task.approvalMode ?? "ask"}`)}</MetaItem>
            <MetaItem icon={Clock}>
              {t("tasks.detail.createdAt", { time: formatDateTime(task.createdAt, i18n.language) })}
            </MetaItem>
            <MetaItem icon={Clock}>
              {t("tasks.detail.updatedAt", { time: formatDateTime(task.updatedAt, i18n.language) })}
            </MetaItem>
            {task.scheduleId && (
              <MetaItem icon={CalendarClock}>
                <Link to="/admin/schedules" className="text-violet-500 underline-offset-2 hover:underline">
                  {t("tasks.detail.scheduled")}
                </Link>
              </MetaItem>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
