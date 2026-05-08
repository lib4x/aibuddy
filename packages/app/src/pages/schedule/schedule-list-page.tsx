import { useState } from "react";
import { Calendar, EllipsisVertical, Eye, Pencil, Play, Plus, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate } from "react-router-dom";

import type { Schedule, ScheduleLastStatus } from "@zapvol/common";

import { NavPanelHeader } from "@/components/layout/nav-panel-header";
import { Badge } from "@/components/ui/badge";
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
import { ScrollArea } from "@/components/ui/scroll-area";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useRemoveSchedule, useRunScheduleNow, useScheduleList, useToggleSchedule } from "@/hooks/queries/use-schedule";

export function ScheduleListPage() {
  const { t, i18n } = useTranslation("schedule");
  const navigate = useNavigate();
  const list = useScheduleList();
  const toggle = useToggleSchedule();
  const runNow = useRunScheduleNow();
  const remove = useRemoveSchedule();

  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      <NavPanelHeader
        left={<h1 className="text-sm font-semibold">{t("title")}</h1>}
        right={
          <Button size="sm" onClick={() => navigate("/schedules/new")}>
            <Plus />
            {t("newSchedule")}
          </Button>
        }
      />

      <ScrollArea className="flex-1">
        <div className="mx-auto w-full max-w-4xl px-8 py-6">
          <p className="text-muted-foreground mb-6 text-sm">{t("description")}</p>

          {list.isLoading ? (
            <div className="space-y-3">
              <Skeleton className="h-20 w-full" />
              <Skeleton className="h-20 w-full" />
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
          ) : (
            <ul className="space-y-2">
              {list.data?.map((s) => (
                <li key={s.id} className="border-border bg-card flex items-center gap-4 rounded-lg border p-4">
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
                      <h3 className="truncate font-medium">{s.name}</h3>
                      <StatusBadge status={s.lastStatus} error={s.lastError} />
                    </div>
                    <div className="text-muted-foreground mt-0.5 flex flex-wrap gap-x-4 gap-y-1 text-xs">
                      <span className="font-mono">{s.cronExpr}</span>
                      <span>{s.timezone}</span>
                      <span>
                        {t("list.nextRun")}: {formatTime(s.nextRunAt, s.timezone, i18n.language)}
                      </span>
                      <span>
                        {t("list.lastRun")}:{" "}
                        {s.lastRunAt ? formatTime(s.lastRunAt, s.timezone, i18n.language) : t("list.neverRun")}
                      </span>
                    </div>
                  </button>

                  <div className="flex items-center gap-1">
                    <Button size="sm" variant="ghost" disabled={runNow.isPending} onClick={() => runNow.mutate(s.id)}>
                      <Play />
                      {t("list.runNow")}
                    </Button>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button size="icon" variant="ghost">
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
        </div>
      </ScrollArea>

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

function StatusBadge({
  status,
  error,
}: {
  status: ScheduleLastStatus | null | undefined;
  error: string | null | undefined;
}) {
  const { t } = useTranslation("schedule");
  if (!status) return null;
  const variant: "default" | "destructive" | "secondary" =
    status === "success" ? "default" : status === "failed" ? "destructive" : "secondary";
  const badge = (
    <Badge variant={variant} className="text-xs">
      {t(`list.status.${status}`)}
    </Badge>
  );
  if (status !== "failed" || !error) return badge;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="cursor-help">{badge}</span>
      </TooltipTrigger>
      <TooltipContent className="max-w-sm break-words" side="bottom">
        {error}
      </TooltipContent>
    </Tooltip>
  );
}

function formatTime(ms: number, timezone: string, lang: string): string {
  return new Intl.DateTimeFormat(lang, { dateStyle: "short", timeStyle: "short", timeZone: timezone }).format(
    new Date(ms),
  );
}
