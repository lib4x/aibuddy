import { useMemo, useState } from "react";
import { Calendar, CalendarDays, EllipsisVertical, Eye, Loader2, Pencil, Play, Plus, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate } from "react-router-dom";
import { toast } from "sonner";

import type { ScheduleLastStatus } from "@zapvol/common";

import { cn } from "@/lib/utils";
import { NavPanelHeader } from "@/components/layout/nav-panel-header";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Empty } from "@/components/ui/empty";
import { ScrollAreaShadow } from "@/components/ui/scroll-area-shadow";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useRemoveSchedule, useRunScheduleNow, useScheduleList, useToggleSchedule } from "@/hooks/queries/use-schedule";

import { getCronSummary } from "./components/cron-summary";
import { formatRelativeTime } from "./components/relative-time";

export function ScheduleListPage() {
  const { t, i18n } = useTranslation("schedule");
  const navigate = useNavigate();
  const list = useScheduleList();
  const toggle = useToggleSchedule();
  const runNow = useRunScheduleNow();
  const remove = useRemoveSchedule();

  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [showContinuations, setShowContinuations] = useState(false);

  const continuationCount = useMemo(
    () => (list.data ?? []).filter((s) => s.kind === "continuation").length,
    [list.data],
  );

  const visibleSchedules = useMemo(
    () => (list.data ?? []).filter((s) => showContinuations || s.kind !== "continuation"),
    [list.data, showContinuations],
  );

  function handleRunNow(scheduleId: string) {
    toast.promise(runNow.mutateAsync(scheduleId), {
      loading: t("list.runNowPending"),
      success: t("list.runNowSuccess"),
      error: (err: Error) => err.message || t("list.runNowError"),
    });
  }

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      <NavPanelHeader
        left={<h1 className="text-sm font-semibold">{t("title")}</h1>}
        right={
          <div className="flex items-center gap-1">
            <Button size="sm" variant="ghost" asChild>
              <Link to="/schedules/calendar">
                <CalendarDays />
                {t("view.calendar")}
              </Link>
            </Button>
            <Button size="sm" onClick={() => navigate("/schedules/new")}>
              <Plus />
              {t("newSchedule")}
            </Button>
          </div>
        }
      />

      <ScrollAreaShadow className="flex-1">
        <div className="p-6">
          <div className="mx-auto max-w-3xl">
            <p className="text-muted-foreground mb-5 text-sm">{t("description")}</p>

            {list.isLoading ? (
              <div className="divide-foreground/8 border-foreground/8 divide-y border-y">
                <Skeleton className="my-3 h-12 w-full" />
                <Skeleton className="my-3 h-12 w-full" />
              </div>
            ) : list.data?.length === 0 ? (
              <Empty className="py-16">
                <Calendar className="text-muted-foreground size-10" />
                <div className="text-muted-foreground text-sm">{t("list.empty")}</div>
                <Button onClick={() => navigate("/schedules/new")}>
                  <Plus />
                  {t("newSchedule")}
                </Button>
              </Empty>
            ) : visibleSchedules.length === 0 ? (
              <div className="py-12 text-center">
                <p className="text-muted-foreground text-sm">{t("list.allContinuations")}</p>
                <button
                  type="button"
                  onClick={() => setShowContinuations(true)}
                  className="text-primary mt-2 text-xs hover:underline"
                >
                  {t("list.showContinuations", { count: continuationCount })}
                </button>
              </div>
            ) : (
              <ul className="divide-foreground/8 border-foreground/8 divide-y border-y">
                {visibleSchedules.map((s) => (
                  <li
                    key={s.id}
                    className="hover:bg-muted/30 group flex items-center gap-3 px-1 py-3 transition-colors"
                  >
                    <Switch
                      checked={s.enabled}
                      disabled={toggle.isPending}
                      onCheckedChange={(enabled) => toggle.mutate({ id: s.id, enabled })}
                    />
                    <button
                      type="button"
                      className="min-w-0 flex-1 cursor-pointer text-left"
                      onClick={() => navigate(`/schedules/${s.id}`)}
                    >
                      <div className="flex items-center gap-2">
                        <h3 className={cn("truncate text-sm font-medium", !s.enabled && "text-muted-foreground")}>
                          {s.name}
                        </h3>
                        <StatusDot status={s.lastStatus} error={s.lastError} />
                      </div>
                      <div className="text-muted-foreground mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                        <span>{getCronSummary(s.cronPreset, s.cronPresetData ?? {}, t)}</span>
                        <Dot />
                        <span>{s.timezone}</span>
                        <Dot />
                        <span>
                          {t("list.nextRun")}: {formatRelativeTime(s.nextRunAt, i18n.language)}
                        </span>
                        {s.lastRunAt ? (
                          <>
                            <Dot />
                            <span>
                              {t("list.lastRun")}: {formatRelativeTime(s.lastRunAt, i18n.language)}
                            </span>
                          </>
                        ) : null}
                      </div>
                    </button>

                    <div className="flex items-center gap-0.5 opacity-60 transition-opacity group-hover:opacity-100">
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <Button
                            size="icon-sm"
                            variant="ghost"
                            disabled={runNow.isPending}
                            onClick={() => handleRunNow(s.id)}
                          >
                            {runNow.isPending && runNow.variables === s.id ? (
                              <Loader2 className="animate-spin" />
                            ) : (
                              <Play />
                            )}
                          </Button>
                        </TooltipTrigger>
                        <TooltipContent>
                          {runNow.isPending && runNow.variables === s.id ? t("list.runNowPending") : t("list.runNow")}
                        </TooltipContent>
                      </Tooltip>
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button size="icon-sm" variant="ghost">
                            <EllipsisVertical />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          {s.lastTaskId && (
                            <DropdownMenuItem asChild>
                              <Link to={`/tasks/${s.lastTaskId}`}>
                                <Eye /> {t("list.openLastTask")}
                              </Link>
                            </DropdownMenuItem>
                          )}
                          <DropdownMenuItem onClick={() => navigate(`/schedules/${s.id}/edit`)}>
                            <Pencil /> {t("list.edit")}
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            onClick={() => setConfirmDelete(s.id)}
                            className="text-destructive focus:text-destructive"
                          >
                            <Trash2 /> {t("list.delete")}
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>
                  </li>
                ))}
              </ul>
            )}

            {continuationCount > 0 && visibleSchedules.length > 0 && (
              <button
                type="button"
                onClick={() => setShowContinuations((v) => !v)}
                className="text-muted-foreground hover:text-foreground mt-3 text-xs underline-offset-2 hover:underline"
              >
                {showContinuations
                  ? t("list.hideContinuations", { count: continuationCount })
                  : t("list.showContinuations", { count: continuationCount })}
              </button>
            )}
          </div>
        </div>
      </ScrollAreaShadow>

      <Dialog open={!!confirmDelete} onOpenChange={(o) => !o && setConfirmDelete(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("list.delete")}</DialogTitle>
            <DialogDescription>{t("list.confirmDelete")}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmDelete(null)}>
              {t("form.cancel")}
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                if (confirmDelete) remove.mutate(confirmDelete);
                setConfirmDelete(null);
              }}
            >
              {t("list.delete")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function Dot() {
  return <span className="text-muted-foreground/40 select-none">·</span>;
}

const STATUS_DOT_COLOR: Record<ScheduleLastStatus, string> = {
  running: "bg-sky-500 animate-pulse",
  success: "bg-emerald-500",
  failed: "bg-destructive",
  skipped_quota: "bg-amber-500",
  skipped_disabled: "bg-muted-foreground/40",
};

function StatusDot({
  status,
  error,
}: {
  status: ScheduleLastStatus | null | undefined;
  error: string | null | undefined;
}) {
  const { t } = useTranslation("schedule");
  if (!status) return null;

  const dot = (
    <span
      className={cn("inline-block size-1.5 shrink-0 rounded-full", STATUS_DOT_COLOR[status])}
      aria-label={t(`list.status.${status}`)}
    />
  );

  if (status !== "failed" || !error) return dot;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="cursor-help">{dot}</span>
      </TooltipTrigger>
      <TooltipContent className="max-w-sm break-words" side="bottom">
        {error}
      </TooltipContent>
    </Tooltip>
  );
}
