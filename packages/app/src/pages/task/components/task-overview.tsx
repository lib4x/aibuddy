import { useEffect, useState } from "react";
import { ChartNoAxesColumn, ChevronRight, Clock, Coins, FileText } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { DeliveryArtifactListItem } from "@aibuddy/common";

import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { usePlatform } from "@/context/platform-context";
import { useTaskOverview } from "@/hooks/queries/use-task";

import { TaskRatingForm } from "./task-rating";

interface TaskOverviewProps {
  taskId: string;
  files: DeliveryArtifactListItem[];
  onOpenFile: (path: string) => void;
  onOpenDeliverables: () => void;
}

export function TaskOverview({ taskId, files, onOpenFile, onOpenDeliverables }: TaskOverviewProps) {
  const { t, i18n } = useTranslation("task");
  const platform = usePlatform();
  const [open, setOpen] = useState(false);
  const credits = useTaskOverview(taskId, open && platform === "web");
  const data = credits.data;
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    setElapsed(0);
    if (!open || !data?.isExecuting || credits.isError) return;
    const started = performance.now();
    const timer = setInterval(() => setElapsed(performance.now() - started), 1000);
    return () => clearInterval(timer);
  }, [open, data?.measuredAt, data?.isExecuting, credits.isError]);
  const durationMs = data?.executionDurationMs;
  const seconds = Math.floor(((durationMs ?? 0) + Math.min(elapsed, 60_000)) / 1000);
  const duration =
    durationMs == null
      ? "—"
      : seconds < 60
        ? t("overview.seconds", { count: seconds })
        : seconds < 3600
          ? t("overview.minutesSeconds", { minutes: Math.floor(seconds / 60), seconds: seconds % 60 })
          : t("overview.hoursMinutes", { hours: Math.floor(seconds / 3600), minutes: Math.floor(seconds / 60) % 60 });
  const amount = credits.isError
    ? t("overview.unavailable")
    : !data
      ? t("overview.loading")
      : data.transactionCount === 0
        ? t("overview.unrecorded")
        : new Intl.NumberFormat(i18n.language).format(data.consumed);

  if (platform !== "web") return null;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className="text-muted-foreground hover:text-foreground data-[state=open]:bg-accent data-[state=open]:text-foreground h-7 shrink-0 gap-1.5 px-2 text-xs"
        >
          <ChartNoAxesColumn className="size-3.5" />
          {t("overview.label")}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        sideOffset={8}
        collisionPadding={12}
        className="max-h-[85vh] w-80 max-w-[calc(100vw-24px)] overflow-y-auto p-0"
      >
        <div className="px-5 pt-4 pb-5">
          <h2 className="text-muted-foreground mb-4 text-sm font-medium">{t("overview.title")}</h2>
          <div className="flex items-center justify-between gap-4 text-sm" aria-live="polite">
            <span className="text-muted-foreground flex items-center gap-2">
              <Coins className="size-4" />
              {t("overview.consumed")}
            </span>
            <span className="font-medium tabular-nums">{amount}</span>
          </div>
          <div className="mt-3 flex items-center justify-between gap-4 text-sm">
            <span className="text-muted-foreground flex items-center gap-2">
              <Clock className="size-4" />
              {t("overview.executionTime")}
            </span>
            <span className="font-medium tabular-nums" title={t("overview.timeNote")}>
              {duration}
            </span>
          </div>
          {credits.isError && (
            <Button variant="ghost" size="sm" className="mt-1 h-7 px-0 text-xs" onClick={() => void credits.refetch()}>
              {t("retry")}
            </Button>
          )}
        </div>
        <section className="border-t px-5 py-4" aria-labelledby="task-overview-files">
          <h3
            id="task-overview-files"
            className="text-muted-foreground mb-3 flex items-center gap-2 text-sm font-medium"
          >
            {t("overview.files")}
            <span className="text-xs font-normal tabular-nums">{files.length}</span>
          </h3>
          {files.length > 0 ? (
            <div className="space-y-1">
              {files.slice(0, 3).map((file) => {
                const name = file.path.split(/[\\/]/).pop() || file.path;
                return (
                  <button
                    key={file.id}
                    type="button"
                    title={name}
                    onClick={() => {
                      setOpen(false);
                      onOpenFile(file.path);
                    }}
                    className="hover:bg-accent flex w-full items-center gap-2 rounded-sm py-2 text-left"
                  >
                    <FileText className="stroke-background size-6 shrink-0 fill-blue-500" />
                    <span className="min-w-0 truncate text-sm">{name}</span>
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="bg-muted text-muted-foreground flex min-h-12 items-center justify-center gap-2 rounded-md text-xs">
              <FileText className="size-4" />
              {t("overview.noFiles")}
            </div>
          )}
          {files.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                onOpenDeliverables();
              }}
              className="text-muted-foreground hover:text-foreground mt-3 flex w-full items-center justify-between py-1 text-sm"
            >
              {t("overview.viewAll")}
              <ChevronRight className="size-4" />
            </button>
          )}
        </section>
        <TaskRatingForm
          key={`${taskId}:${data?.latestCompletedMessageId ?? "none"}:${data?.latestCompletedExecutionId ?? "none"}:${data?.rating?.updatedAt ?? "none"}`}
          taskId={taskId}
          overview={data}
        />
      </PopoverContent>
    </Popover>
  );
}
