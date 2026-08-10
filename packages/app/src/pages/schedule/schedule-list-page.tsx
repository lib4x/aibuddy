import { useMemo, useState } from "react";
import { Calendar, EllipsisVertical, Eye, Loader2, Pencil, Play, Plus, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate } from "react-router-dom";
import { toast } from "sonner";

import type { Schedule } from "@aibuddy/common";

import { formatRelativeTime } from "@/lib/relative-time";
import { cn } from "@/lib/utils";
import { ModelSelectorLogo } from "@/components/ai-elements/model-selector";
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
import { useRemoveSchedule, useRunScheduleNow, useScheduleList, useToggleSchedule } from "@/hooks/queries/use-schedule";

import { getCronSummary } from "./components/cron-summary";
import { formatScheduleTime, ScheduleRing, ScheduleStatusPill } from "./components/schedule-visuals";

export function ScheduleListPage() {
  const { t, i18n } = useTranslation("schedule");
  const navigate = useNavigate();
  const list = useScheduleList();
  const toggle = useToggleSchedule();
  const runNow = useRunScheduleNow();
  const remove = useRemoveSchedule();

  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [showContinuations, setShowContinuations] = useState(false);

  const groups = useMemo(() => {
    const all = list.data ?? [];
    const primary = all.filter((s) => s.kind !== "continuation");
    return {
      attention: primary.filter((s) => s.enabled && s.lastStatus === "failed"),
      active: primary.filter((s) => s.enabled && s.lastStatus !== "failed"),
      paused: primary.filter((s) => !s.enabled),
      continuations: all.filter((s) => s.kind === "continuation"),
    };
  }, [list.data]);

  const nextUp = useMemo(() => {
    const candidates = [...groups.attention, ...groups.active].filter((s) => Number.isFinite(s.nextRunAt));
    if (candidates.length === 0) return null;
    return candidates.reduce((soonest, s) => (s.nextRunAt < soonest.nextRunAt ? s : soonest));
  }, [groups.attention, groups.active]);

  const primaryCount = groups.attention.length + groups.active.length + groups.paused.length;

  function handleRunNow(scheduleId: string) {
    toast.promise(runNow.mutateAsync(scheduleId), {
      loading: t("list.runNowPending"),
      success: t("list.runNowSuccess"),
      error: (err: Error) => err.message || t("list.runNowError"),
    });
  }

  const rowProps = {
    lang: i18n.language,
    onOpen: (id: string) => navigate(`/schedules/${id}`),
    onToggle: (id: string, enabled: boolean) => toggle.mutate({ id, enabled }),
    toggleBusy: toggle.isPending,
    onRunNow: handleRunNow,
    runningId: runNow.isPending ? (runNow.variables as string) : null,
    onEdit: (id: string) => navigate(`/schedules/${id}/edit`),
    onDelete: (id: string) => setConfirmDelete(id),
    t,
  };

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

      <ScrollAreaShadow className="flex-1">
        <div className="p-6">
          <div className="mx-auto max-w-3xl">
            {list.isLoading ? (
              <div className="space-y-3">
                <Skeleton className="h-20 w-full rounded-2xl" />
                <Skeleton className="h-14 w-full rounded-xl" />
                <Skeleton className="h-14 w-full rounded-xl" />
              </div>
            ) : primaryCount === 0 && groups.continuations.length === 0 ? (
              <Empty className="py-16">
                <Calendar className="text-muted-foreground size-10" />
                <div className="text-muted-foreground text-sm">{t("list.empty")}</div>
                <Button onClick={() => navigate("/schedules/new")}>
                  <Plus />
                  {t("newSchedule")}
                </Button>
              </Empty>
            ) : (
              <>
                {nextUp && (
                  <NextUpHero
                    schedule={nextUp}
                    lang={i18n.language}
                    onOpen={() => navigate(`/schedules/${nextUp.id}`)}
                    onRunNow={() => handleRunNow(nextUp.id)}
                    runBusy={runNow.isPending && runNow.variables === nextUp.id}
                    t={t}
                  />
                )}

                {groups.attention.length > 0 && (
                  <Group label={t("list.groups.attention")} count={groups.attention.length} tone="alert">
                    {groups.attention.map((s) => (
                      <ScheduleRow key={s.id} schedule={s} {...rowProps} />
                    ))}
                  </Group>
                )}

                {groups.active.length > 0 && (
                  <Group label={t("list.groups.active")} count={groups.active.length}>
                    {groups.active.map((s) => (
                      <ScheduleRow key={s.id} schedule={s} {...rowProps} />
                    ))}
                  </Group>
                )}

                {groups.paused.length > 0 && (
                  <Group label={t("list.groups.paused")} count={groups.paused.length}>
                    {groups.paused.map((s) => (
                      <ScheduleRow key={s.id} schedule={s} {...rowProps} />
                    ))}
                  </Group>
                )}

                {groups.continuations.length > 0 && (
                  <>
                    <button
                      type="button"
                      onClick={() => setShowContinuations((v) => !v)}
                      className="text-muted-foreground hover:text-foreground mt-6 text-xs underline-offset-2 hover:underline"
                    >
                      {showContinuations
                        ? t("list.hideContinuations", { count: groups.continuations.length })
                        : t("list.showContinuations", { count: groups.continuations.length })}
                    </button>
                    {showContinuations && (
                      <Group label={t("list.groups.continuations")} count={groups.continuations.length}>
                        {groups.continuations.map((s) => (
                          <ScheduleRow key={s.id} schedule={s} {...rowProps} />
                        ))}
                      </Group>
                    )}
                  </>
                )}
              </>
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

// ---------------------------------------------------------------------------

type TFn = ReturnType<typeof useTranslation>["t"];

function Group({
  label,
  count,
  tone = "default",
  children,
}: {
  label: string;
  count: number;
  tone?: "default" | "alert";
  children: React.ReactNode;
}) {
  return (
    <section className="mt-6 first:mt-0">
      <div className="mb-1 flex items-center gap-2 px-2.5">
        <span
          className={cn(
            "text-xs font-semibold tracking-wider uppercase",
            tone === "alert" ? "text-destructive" : "text-muted-foreground",
          )}
        >
          {label}
        </span>
        <span
          className={cn(
            "rounded-full px-1.5 text-xs font-semibold tabular-nums",
            tone === "alert" ? "bg-destructive/10 text-destructive" : "bg-muted text-muted-foreground",
          )}
        >
          {count}
        </span>
      </div>
      <ul>{children}</ul>
    </section>
  );
}

function NextUpHero({
  schedule: s,
  lang,
  onOpen,
  onRunNow,
  runBusy,
  t,
}: {
  schedule: Schedule;
  lang: string;
  onOpen: () => void;
  onRunNow: () => void;
  runBusy: boolean;
  t: TFn;
}) {
  return (
    <div className="from-muted/40 to-muted/10 mb-2 flex items-center gap-4 rounded-2xl border bg-gradient-to-b px-5 py-4">
      <ScheduleRing
        preset={s.cronPreset}
        data={s.cronPresetData ?? {}}
        nextRunAt={s.nextRunAt}
        lastRunAt={s.lastRunAt}
        size={46}
      />
      <button type="button" className="min-w-0 flex-1 cursor-pointer text-left" onClick={onOpen}>
        <div className="text-muted-foreground text-xs font-semibold tracking-wider uppercase">{t("list.nextUp")}</div>
        <div className="mt-0.5 truncate text-base font-semibold">{s.name}</div>
        <div className="text-muted-foreground mt-1 flex items-center gap-2 text-xs">
          <ScheduleMeta schedule={s} t={t} />
        </div>
      </button>
      <div className="shrink-0 text-right">
        <div className="text-base font-semibold tabular-nums">{formatRelativeTime(s.nextRunAt, lang)}</div>
        <div className="text-muted-foreground text-xs tabular-nums">
          {formatScheduleTime(s.nextRunAt, s.timezone, lang)}
        </div>
      </div>
      <Button size="sm" variant="outline" className="shrink-0" disabled={runBusy} onClick={onRunNow}>
        {runBusy ? <Loader2 className="animate-spin" /> : <Play />}
        {t("list.runNow")}
      </Button>
    </div>
  );
}

function ScheduleRow({
  schedule: s,
  lang,
  onOpen,
  onToggle,
  toggleBusy,
  onRunNow,
  runningId,
  onEdit,
  onDelete,
  t,
}: {
  schedule: Schedule;
  lang: string;
  onOpen: (id: string) => void;
  onToggle: (id: string, enabled: boolean) => void;
  toggleBusy: boolean;
  onRunNow: (id: string) => void;
  runningId: string | null;
  onEdit: (id: string) => void;
  onDelete: (id: string) => void;
  t: TFn;
}) {
  return (
    <li className="group hover:bg-muted/40 flex items-center gap-3 rounded-xl px-2.5 py-2.5 transition-colors">
      <Switch checked={s.enabled} disabled={toggleBusy} onCheckedChange={(enabled) => onToggle(s.id, enabled)} />
      <button type="button" className="min-w-0 flex-1 cursor-pointer text-left" onClick={() => onOpen(s.id)}>
        <div className={cn("truncate text-sm font-medium", !s.enabled && "text-muted-foreground")}>{s.name}</div>
        <div className="text-muted-foreground mt-1 flex items-center gap-2 text-xs">
          <ScheduleMeta schedule={s} t={t} />
        </div>
      </button>

      <div className="shrink-0 text-right">
        {s.enabled ? (
          <>
            <div className="text-sm font-medium tabular-nums">{formatRelativeTime(s.nextRunAt, lang)}</div>
            <div className="text-muted-foreground text-xs tabular-nums">
              {formatScheduleTime(s.nextRunAt, s.timezone, lang)}
            </div>
          </>
        ) : (
          <div className="text-muted-foreground/60 text-sm">—</div>
        )}
      </div>

      <div className="text-muted-foreground/50 group-hover:text-muted-foreground flex shrink-0 items-center gap-0.5 transition-colors">
        <Button
          size="icon-sm"
          variant="ghost"
          disabled={runningId != null}
          onClick={() => onRunNow(s.id)}
          aria-label={t("list.runNow")}
        >
          {runningId === s.id ? <Loader2 className="animate-spin" /> : <Play />}
        </Button>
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
            <DropdownMenuItem onClick={() => onEdit(s.id)}>
              <Pencil /> {t("list.edit")}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => onDelete(s.id)} className="text-destructive focus:text-destructive">
              <Trash2 /> {t("list.delete")}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </li>
  );
}

function ScheduleMeta({ schedule: s, t }: { schedule: Schedule; t: TFn }) {
  return (
    <>
      {s.modelSlug ? (
        <span className="flex min-w-0 items-center gap-1.5">
          <ModelSelectorLogo className="size-3.5 shrink-0" provider={s.modelProvider ?? "platform"} />
          <span className="truncate">{s.modelSlug}</span>
        </span>
      ) : null}
      {s.modelSlug ? <Sep /> : null}
      <span className="truncate">{getCronSummary(s.cronPreset, s.cronPresetData ?? {}, t)}</span>
      <Sep />
      <ScheduleStatusPill status={s.lastStatus} error={s.lastError} />
    </>
  );
}

function Sep() {
  return <span className="text-muted-foreground/40 select-none">·</span>;
}
