import { ArrowLeft, Calendar, CheckCircle2, Loader2, Pencil, Play, XCircle } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate, useParams } from "react-router-dom";
import { toast } from "sonner";

import type { ScheduleLastStatus, ScheduleRun } from "@zapvol/common";

import { NavPanelHeader } from "@/components/layout/nav-panel-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ScrollAreaShadow } from "@/components/ui/scroll-area-shadow";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useRunScheduleNow, useScheduleDetail, useScheduleRuns, useToggleSchedule } from "@/hooks/queries/use-schedule";

export function ScheduleDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { t, i18n } = useTranslation("schedule");
  const navigate = useNavigate();
  const detail = useScheduleDetail(id);
  const runs = useScheduleRuns(id, { limit: 50 });
  const toggle = useToggleSchedule();
  const runNow = useRunScheduleNow();

  if (detail.isLoading || !id) {
    return (
      <div className="flex flex-1 items-center justify-center">
        <Loader2 className="animate-spin" />
      </div>
    );
  }

  const s = detail.data;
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
            <Button size="icon-sm" variant="ghost" onClick={() => navigate("/schedules")}>
              <ArrowLeft />
            </Button>
            <h1 className="truncate text-sm font-semibold">{s.name}</h1>
            {!s.enabled && (
              <Badge variant="secondary" className="text-xs">
                disabled
              </Badge>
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
          <div className="mx-auto max-w-3xl space-y-6">
            {/* Meta */}
            <section className="border-border bg-card grid grid-cols-2 gap-4 rounded-lg border p-4 text-sm">
              <Field label={t("detail.trigger")}>
                <code className="font-mono text-xs">{s.cronExpr}</code>
                <span className="text-muted-foreground ml-2 text-xs">{s.timezone}</span>
              </Field>
              <Field label={t("list.nextRun")}>{formatTime(s.nextRunAt, s.timezone, i18n.language)}</Field>
              <Field label={t("list.lastRun")}>
                {s.lastRunAt ? formatTime(s.lastRunAt, s.timezone, i18n.language) : t("list.neverRun")}
              </Field>
              <Field label="Kind">
                <Badge variant="outline" className="text-xs">
                  {s.kind}
                </Badge>
                {s.runsRemaining != null && (
                  <span className="text-muted-foreground ml-2 text-xs">runs left: {s.runsRemaining}</span>
                )}
              </Field>
              <Field label={t("detail.prompt")} className="col-span-2">
                <pre className="bg-muted text-foreground/80 mt-1 max-h-32 overflow-auto rounded p-2 text-xs whitespace-pre-wrap">
                  {s.prompt}
                </pre>
              </Field>
            </section>

            {/* Last 7 days summary */}
            {runs.data && runs.data.length > 0 && <Last7DaysSummary runs={runs.data} runsCap={50} />}

            {/* Run history */}
            <section>
              <h2 className="mb-2 flex items-center gap-2 text-sm font-semibold">
                <Calendar className="size-4" />
                {t("detail.history")}
                {runs.data && runs.data.length > 0 && (
                  <span className="text-muted-foreground text-xs font-normal">({runs.data.length})</span>
                )}
              </h2>
              {runs.isLoading ? (
                <div className="space-y-2">
                  <Skeleton className="h-12 w-full" />
                  <Skeleton className="h-12 w-full" />
                </div>
              ) : runs.data && runs.data.length > 0 ? (
                <ol className="space-y-1.5">
                  {runs.data.map((r) => (
                    <RunRow key={r.id} run={r} timezone={s.timezone} lang={i18n.language} />
                  ))}
                </ol>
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
// Last 7 days summary — computed client-side from already-loaded runs
// ---------------------------------------------------------------------------

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

function Last7DaysSummary({ runs, runsCap }: { runs: ScheduleRun[]; runsCap: number }) {
  const { t } = useTranslation("schedule");
  const since = Date.now() - SEVEN_DAYS_MS;
  const recent = runs.filter((r) => r.ranAt >= since);

  // Heuristic: if we hit the runs limit AND oldest loaded run is still inside 7d,
  // there are likely older fires we couldn't load — flag as "≥" to be honest.
  const oldestRun = runs[runs.length - 1];
  const hitCap = runs.length >= runsCap && oldestRun && oldestRun.ranAt >= since;

  const total = recent.length;
  if (total === 0) return null;

  const success = recent.filter((r) => r.status === "success").length;
  const failed = recent.filter((r) => r.status === "failed").length;
  const skipped = total - success - failed;
  const successRate = total > 0 ? Math.round((success / total) * 100) : 0;

  return (
    <section className="border-border bg-card rounded-lg border p-4">
      <h2 className="text-muted-foreground mb-3 text-xs font-medium tracking-wide uppercase">
        {t("detail.last7Days.title")}
      </h2>
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <Stat label={t("detail.last7Days.fires")} value={`${hitCap ? "≥" : ""}${total}`} color="text-foreground" />
        <Stat label={t("detail.last7Days.success")} value={String(success)} color="text-emerald-600" />
        <Stat
          label={t("detail.last7Days.failed")}
          value={String(failed)}
          color={failed > 0 ? "text-destructive" : "text-muted-foreground"}
        />
        <Stat
          label={t("detail.last7Days.successRate")}
          value={`${successRate}%`}
          color={successRate >= 90 ? "text-emerald-600" : successRate >= 50 ? "text-amber-600" : "text-destructive"}
        />
      </div>
      {skipped > 0 && (
        <p className="text-muted-foreground mt-2 text-xs">{t("detail.last7Days.skippedNote", { count: skipped })}</p>
      )}
    </section>
  );
}

function Stat({ label, value, color }: { label: string; value: string; color: string }) {
  return (
    <div>
      <p className={`text-lg leading-tight font-semibold tabular-nums ${color}`}>{value}</p>
      <p className="text-muted-foreground text-xs">{label}</p>
    </div>
  );
}

function Field({ label, children, className }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={className}>
      <div className="text-muted-foreground mb-1 text-xs font-medium">{label}</div>
      <div>{children}</div>
    </div>
  );
}

function RunRow({ run, timezone, lang }: { run: ScheduleRun; timezone: string; lang: string }) {
  const { t } = useTranslation("schedule");
  return (
    <li className="border-border bg-card flex items-center gap-3 rounded-md border px-3 py-2 text-sm">
      <StatusIcon status={run.status} />
      <span className="font-mono text-xs">{formatTime(run.ranAt, timezone, lang)}</span>
      <Badge variant={statusVariant(run.status)} className="text-xs">
        {t(`list.status.${run.status}`)}
      </Badge>
      {run.errorMessage && (
        <Tooltip>
          <TooltipTrigger asChild>
            <span className="text-destructive cursor-help truncate text-xs">{run.errorMessage}</span>
          </TooltipTrigger>
          <TooltipContent className="max-w-md break-words">{run.errorMessage}</TooltipContent>
        </Tooltip>
      )}
      <div className="flex-1" />
      {run.taskId && (
        <Link to={`/tasks/${run.taskId}`} className="text-primary text-xs hover:underline">
          {t("detail.viewTask")} →
        </Link>
      )}
    </li>
  );
}

function StatusIcon({ status }: { status: ScheduleLastStatus }) {
  if (status === "running") return <Loader2 className="size-4 shrink-0 animate-spin text-sky-500" />;
  if (status === "success") return <CheckCircle2 className="size-4 shrink-0 text-emerald-600" />;
  if (status === "failed") return <XCircle className="text-destructive size-4 shrink-0" />;
  return <Calendar className="text-muted-foreground size-4 shrink-0" />;
}

function statusVariant(status: ScheduleLastStatus): "default" | "destructive" | "secondary" | "outline" {
  if (status === "success") return "default";
  if (status === "failed") return "destructive";
  if (status === "running") return "outline";
  return "secondary";
}

function formatTime(ms: number, timezone: string, lang: string): string {
  return new Intl.DateTimeFormat(lang, { dateStyle: "short", timeStyle: "short", timeZone: timezone }).format(
    new Date(ms),
  );
}
