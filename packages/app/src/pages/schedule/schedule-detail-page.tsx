import { useMemo } from "react";
import { Check, Loader2, Pause, Pencil, Play, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate, useParams } from "react-router-dom";
import { toast } from "sonner";

import type { ScheduleLastStatus, ScheduleRun } from "@aibuddy/common";

import { formatRelativeTime } from "@/lib/relative-time";
import { cn } from "@/lib/utils";
import { ModelSelectorLogo } from "@/components/ai-elements/model-selector";
import { NavPanelHeader } from "@/components/layout/nav-panel-header";
import { PageBreadcrumb } from "@/components/layout/page-breadcrumb";
import { Button } from "@/components/ui/button";
import { ScrollAreaShadow } from "@/components/ui/scroll-area-shadow";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useRunScheduleNow, useScheduleDetail, useScheduleRuns, useToggleSchedule } from "@/hooks/queries/use-schedule";

import { getCronSummary } from "./components/cron-summary";
import { formatScheduleTime, ScheduleRing } from "./components/schedule-visuals";

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
const RUNS_CAP = 50;
const SPARKLINE_COUNT = 20;

export function ScheduleDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { t, i18n } = useTranslation("schedule");
  const { t: tTask } = useTranslation("task");
  const { t: tMenu } = useTranslation("menu");
  const lang = i18n.language;
  const navigate = useNavigate();
  const detail = useScheduleDetail(id);
  const runs = useScheduleRuns(id, { limit: RUNS_CAP });
  const toggle = useToggleSchedule();
  const runNow = useRunScheduleNow();

  const s = detail.data;

  if (detail.isLoading || !id) {
    return (
      <div className="flex flex-1 items-center justify-center">
        <Loader2 className="animate-spin" />
      </div>
    );
  }

  if (!s) {
    return (
      <div className="text-muted-foreground flex flex-1 items-center justify-center text-sm">{t("list.empty")}</div>
    );
  }

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      <NavPanelHeader
        left={
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <PageBreadcrumb items={[{ label: tMenu("schedules"), href: "/schedules" }, { label: s.name }]} />
            {!s.enabled && (
              <span className="text-muted-foreground bg-muted inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs">
                <Pause className="size-3" />
                {t("detail.paused")}
              </span>
            )}
          </div>
        }
        right={
          <>
            <Button
              size="sm"
              variant="ghost"
              disabled={runNow.isPending}
              onClick={() => {
                toast.promise(runNow.mutateAsync(id), {
                  loading: t("list.runNowPending"),
                  success: t("list.runNowSuccess"),
                  error: (err: Error) => err.message || t("list.runNowError"),
                });
              }}
            >
              {runNow.isPending ? <Loader2 className="animate-spin" /> : <Play />}
              {runNow.isPending ? t("list.runNowPending") : t("list.runNow")}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => navigate(`/schedules/${id}/edit`)}>
              <Pencil />
              {t("list.edit")}
            </Button>
            <Switch
              checked={s.enabled}
              disabled={toggle.isPending}
              onCheckedChange={(enabled) => toggle.mutate({ id, enabled })}
            />
          </>
        }
      />

      <ScrollAreaShadow className="flex-1">
        <div className="p-6">
          <div className="mx-auto flex max-w-3xl flex-col gap-6">
            {/* Focal band — next fire + health at a glance */}
            <div className="from-muted/40 to-muted/10 flex items-center gap-4 rounded-2xl border bg-gradient-to-b px-5 py-4">
              <ScheduleRing
                preset={s.cronPreset}
                data={s.cronPresetData ?? {}}
                nextRunAt={s.nextRunAt}
                lastRunAt={s.lastRunAt}
                size={48}
              />
              <div className="min-w-0 flex-1">
                <div className="text-muted-foreground text-xs font-semibold tracking-wider uppercase">
                  {t("list.nextUp")}
                </div>
                <div className="mt-0.5 text-lg font-semibold tabular-nums">
                  {s.enabled ? (
                    <>
                      {formatRelativeTime(s.nextRunAt, lang)}
                      <span className="text-muted-foreground font-normal">
                        {" · "}
                        {formatScheduleTime(s.nextRunAt, s.timezone, lang)}
                      </span>
                    </>
                  ) : (
                    <span className="text-muted-foreground">{t("detail.paused")}</span>
                  )}
                </div>
                <div className="text-muted-foreground mt-1.5 flex flex-wrap items-center gap-2 text-xs">
                  {s.modelSlug ? (
                    <>
                      <span className="flex items-center gap-1.5">
                        <ModelSelectorLogo className="size-3.5 shrink-0" provider={s.modelProvider ?? "platform"} />
                        {s.modelSlug}
                      </span>
                      <Sep />
                    </>
                  ) : null}
                  <span>{getCronSummary(s.cronPreset, s.cronPresetData ?? {}, t)}</span>
                  <Sep />
                  <span>{s.timezone}</span>
                  {s.lastRunAt ? (
                    <>
                      <Sep />
                      <span>{t("detail.lastRanAt", { time: formatScheduleTime(s.lastRunAt, s.timezone, lang) })}</span>
                    </>
                  ) : null}
                </div>
              </div>
              <HealthReadout runs={runs.data} />
            </div>

            {/* Instruction */}
            <section>
              <SectionLabel>{t("detail.prompt")}</SectionLabel>
              <div className="bg-card rounded-xl border p-4">
                <div className="text-muted-foreground mb-3 flex items-center gap-2 border-b pb-3 text-xs font-medium">
                  {s.modelSlug ? (
                    <span className="text-foreground flex items-center gap-1.5">
                      <ModelSelectorLogo className="size-4 shrink-0" provider={s.modelProvider ?? "platform"} />
                      {s.modelSlug}
                    </span>
                  ) : (
                    <span>{t("detail.defaultModel")}</span>
                  )}
                  <Sep />
                  <span>{tTask(`planning.${s.planningMode ?? "classic"}.title`)}</span>
                </div>
                <p className="text-foreground/80 text-sm leading-relaxed whitespace-pre-wrap">{s.prompt}</p>
              </div>
            </section>

            {/* Last 7 days — always shown once runs settle; empty state when no data. */}
            {runs.data && <Last7Days runs={runs.data} />}

            {/* Run history */}
            <section>
              <SectionLabel count={runs.data?.length}>{t("detail.history")}</SectionLabel>
              {runs.isLoading ? (
                <div className="space-y-2">
                  <Skeleton className="h-10 w-full" />
                  <Skeleton className="h-10 w-full" />
                </div>
              ) : runs.data && runs.data.length > 0 ? (
                <ul className="rounded-xl border">
                  {runs.data.map((r, i) => (
                    <RunRow key={r.id} run={r} timezone={s.timezone} lang={lang} last={i === runs.data.length - 1} />
                  ))}
                </ul>
              ) : (
                <p className="text-muted-foreground text-sm italic">{t("detail.noRuns")}</p>
              )}
            </section>
          </div>
        </div>
      </ScrollAreaShadow>
    </div>
  );
}

// ---------------------------------------------------------------------------

function SectionLabel({ children, count }: { children: React.ReactNode; count?: number }) {
  return (
    <h2 className="text-muted-foreground mb-2.5 flex items-center gap-2 text-xs font-semibold tracking-wider uppercase">
      {children}
      {count != null && count > 0 && (
        <span className="bg-muted rounded-full px-1.5 text-xs font-semibold tabular-nums">{count}</span>
      )}
    </h2>
  );
}

function Sep() {
  return <span className="text-muted-foreground/40 select-none">·</span>;
}

// Health rate + a pass/fail sparkline of the most recent runs.
function HealthReadout({ runs }: { runs: ScheduleRun[] | undefined }) {
  const { t } = useTranslation("schedule");
  const stats = useMemo(() => computeSevenDayStats(runs ?? []), [runs]);
  if (!runs || runs.length === 0 || !stats) return null;

  const recent = runs.slice(0, SPARKLINE_COUNT).reverse(); // oldest → newest, left → right

  return (
    <div className="shrink-0 text-right">
      <div
        className={cn(
          "text-xl font-bold tabular-nums",
          stats.successRate >= 90
            ? "text-emerald-600"
            : stats.successRate >= 50
              ? "text-amber-600"
              : "text-destructive",
        )}
      >
        {stats.successRate}%
      </div>
      <div className="text-muted-foreground text-xs font-medium tracking-wide uppercase">
        {t("detail.successRate7d")}
      </div>
      <div className="mt-2 flex h-6 items-end justify-end gap-[3px]">
        {recent.map((r) => (
          <span
            key={r.id}
            className={cn(
              "h-full w-1.5 rounded-sm",
              r.status === "success"
                ? "bg-emerald-500/70"
                : r.status === "failed"
                  ? "bg-destructive"
                  : "bg-muted-foreground/25",
            )}
          />
        ))}
      </div>
    </div>
  );
}

function Last7Days({ runs }: { runs: ScheduleRun[] }) {
  const { t } = useTranslation("schedule");
  const stats = computeSevenDayStats(runs);

  return (
    <section>
      <SectionLabel>{t("detail.last7Days.title")}</SectionLabel>
      {stats ? (
        <>
          <div className="grid grid-cols-2 divide-x divide-y overflow-hidden rounded-xl border sm:grid-cols-4 sm:divide-y-0">
            <Stat label={t("detail.last7Days.fires")} value={`${stats.hitCap ? "≥" : ""}${stats.total}`} />
            <Stat label={t("detail.last7Days.success")} value={String(stats.success)} tone="ok" />
            <Stat
              label={t("detail.last7Days.failed")}
              value={String(stats.failed)}
              tone={stats.failed > 0 ? "bad" : "muted"}
            />
            <Stat
              label={t("detail.last7Days.successRate")}
              value={`${stats.successRate}%`}
              tone={stats.successRate >= 90 ? "ok" : stats.successRate >= 50 ? "warn" : "bad"}
            />
          </div>
          {stats.skipped > 0 && (
            <p className="text-muted-foreground mt-2 text-xs">
              {t("detail.last7Days.skippedNote", { count: stats.skipped })}
            </p>
          )}
        </>
      ) : (
        <div className="text-muted-foreground rounded-xl border border-dashed px-4 py-6 text-center text-sm">
          {t("detail.last7Days.empty")}
        </div>
      )}
    </section>
  );
}

function Stat({ label, value, tone = "default" }: { label: string; value: string; tone?: StatTone }) {
  const color =
    tone === "ok"
      ? "text-emerald-600"
      : tone === "bad"
        ? "text-destructive"
        : tone === "warn"
          ? "text-amber-600"
          : tone === "muted"
            ? "text-muted-foreground"
            : "text-foreground";
  return (
    <div className="p-4">
      <p className={cn("text-xl leading-tight font-bold tabular-nums", color)}>{value}</p>
      <p className="text-muted-foreground mt-0.5 text-xs">{label}</p>
    </div>
  );
}

type StatTone = "default" | "ok" | "bad" | "warn" | "muted";

function RunRow({ run, timezone, lang, last }: { run: ScheduleRun; timezone: string; lang: string; last: boolean }) {
  const { t } = useTranslation("schedule");
  return (
    <li
      className={cn(
        "hover:bg-muted/40 flex items-center gap-3 px-3.5 py-2.5 text-sm transition-colors",
        !last && "border-b",
      )}
    >
      <RunStatusIcon status={run.status} />
      <span className="tabular-nums">{formatScheduleTime(run.ranAt, timezone, lang)}</span>
      <span className="text-muted-foreground">{t(`list.status.${run.status}`)}</span>
      {run.errorMessage && (
        <Tooltip>
          <TooltipTrigger asChild>
            <span className="text-destructive cursor-help truncate text-xs">{run.errorMessage}</span>
          </TooltipTrigger>
          <TooltipContent className="max-w-md break-words">{run.errorMessage}</TooltipContent>
        </Tooltip>
      )}
      <div className="flex-1" />
      <span className="text-muted-foreground text-xs tabular-nums">{formatRelativeTime(run.ranAt, lang)}</span>
      {run.taskId && (
        <Link
          to={`/tasks/${run.taskId}`}
          className="text-foreground/70 hover:text-foreground text-xs whitespace-nowrap"
        >
          {t("detail.viewTask")} →
        </Link>
      )}
    </li>
  );
}

function RunStatusIcon({ status }: { status: ScheduleLastStatus }) {
  const base = "flex size-5 shrink-0 items-center justify-center rounded-full";
  if (status === "running") return <Loader2 className="size-4 shrink-0 animate-spin text-sky-500" />;
  if (status === "success")
    return (
      <span className={cn(base, "bg-emerald-500/10 text-emerald-600")}>
        <Check className="size-3" strokeWidth={3} />
      </span>
    );
  if (status === "failed")
    return (
      <span className={cn(base, "bg-destructive/10 text-destructive")}>
        <X className="size-3" strokeWidth={3} />
      </span>
    );
  return <span className={cn(base, "bg-muted text-muted-foreground")} />;
}

// Client-side 7-day rollup over already-loaded runs. `hitCap` flags that older
// fires likely exist beyond the loaded window (honest "≥" in the count).
function computeSevenDayStats(runs: ScheduleRun[]) {
  const since = Date.now() - SEVEN_DAYS_MS;
  const recent = runs.filter((r) => r.ranAt >= since);
  const total = recent.length;
  if (total === 0) return null;

  const oldest = runs[runs.length - 1];
  const hitCap = runs.length >= RUNS_CAP && oldest && oldest.ranAt >= since;
  const success = recent.filter((r) => r.status === "success").length;
  const failed = recent.filter((r) => r.status === "failed").length;

  return {
    total,
    success,
    failed,
    skipped: total - success - failed,
    successRate: Math.round((success / total) * 100),
    hitCap,
  };
}
