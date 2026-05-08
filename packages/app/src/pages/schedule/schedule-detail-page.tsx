import { ArrowLeft, Calendar, CheckCircle2, Loader2, Pencil, Play, XCircle } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate, useParams } from "react-router-dom";

import type { ScheduleLastStatus, ScheduleRun } from "@zapvol/common";

import { NavPanelHeader } from "@/components/layout/nav-panel-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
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
            <Button size="sm" variant="ghost" disabled={runNow.isPending} onClick={() => runNow.mutate(id)}>
              <Play />
              {t("list.runNow")}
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

      <ScrollArea className="flex-1">
        <div className="mx-auto w-full max-w-3xl space-y-6 px-8 py-6">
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
      </ScrollArea>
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
  if (status === "success") return <CheckCircle2 className="size-4 shrink-0 text-emerald-600" />;
  if (status === "failed") return <XCircle className="text-destructive size-4 shrink-0" />;
  return <Calendar className="text-muted-foreground size-4 shrink-0" />;
}

function statusVariant(status: ScheduleLastStatus): "default" | "destructive" | "secondary" {
  if (status === "success") return "default";
  if (status === "failed") return "destructive";
  return "secondary";
}

function formatTime(ms: number, timezone: string, lang: string): string {
  return new Intl.DateTimeFormat(lang, { dateStyle: "short", timeStyle: "short", timeZone: timezone }).format(
    new Date(ms),
  );
}
