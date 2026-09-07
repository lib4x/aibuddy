/**
 * Run-history readouts for the schedule panel — the 7-day rollup, the pass/fail
 * sparkline, and the recent-runs list. Extracted from the old detail page so the
 * master-detail panel can render the same signals below the inline config.
 */

import { Check, Loader2, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";

import type { ScheduleLastStatus, ScheduleRun } from "@aibuddy/common";

import { formatRelativeTime } from "@/lib/relative-time";
import { cn } from "@/lib/utils";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

import { formatScheduleTime } from "./schedule-visuals";

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
export const RUNS_CAP = 50;
const SPARKLINE_COUNT = 20;

// Client-side 7-day rollup over already-loaded runs. `hitCap` flags that older
// fires likely exist beyond the loaded window (honest "≥" in the count).
export function computeSevenDayStats(runs: ScheduleRun[]) {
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

/** Compact health cell for the status strip: success-rate % over a pass/fail sparkline. */
export function HealthSparkline({ runs }: { runs: ScheduleRun[] | undefined }) {
  const stats = computeSevenDayStats(runs ?? []);
  if (!runs || runs.length === 0 || !stats) {
    return <div className="text-muted-foreground/60 text-sm">—</div>;
  }

  const recent = runs.slice(0, SPARKLINE_COUNT).reverse(); // oldest → newest, left → right

  return (
    <div>
      <div
        className={cn(
          "text-lg leading-none font-bold tabular-nums",
          stats.successRate >= 90
            ? "text-emerald-600"
            : stats.successRate >= 50
              ? "text-amber-600"
              : "text-destructive",
        )}
      >
        {stats.successRate}%
      </div>
      <div className="mt-2 flex h-4 items-end gap-[3px]">
        {recent.map((r) => (
          <span
            key={r.id}
            className={cn(
              "h-full w-1 rounded-sm",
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

export function Last7Days({ runs }: { runs: ScheduleRun[] }) {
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

/** Recent-runs list. `timezone`/`lang` drive the timezone-aware clock. */
export function RunHistory({
  runs,
  timezone,
  lang,
  loading,
}: {
  runs: ScheduleRun[] | undefined;
  timezone: string;
  lang: string;
  loading: boolean;
}) {
  const { t } = useTranslation("schedule");

  return (
    <section>
      <SectionLabel count={runs?.length}>{t("detail.history")}</SectionLabel>
      {loading ? (
        <div className="space-y-2">
          <div className="bg-muted h-10 w-full animate-pulse rounded-md" />
          <div className="bg-muted h-10 w-full animate-pulse rounded-md" />
        </div>
      ) : runs && runs.length > 0 ? (
        <ul className="rounded-xl border">
          {runs.map((r, i) => (
            <RunRow key={r.id} run={r} timezone={timezone} lang={lang} last={i === runs.length - 1} />
          ))}
        </ul>
      ) : (
        <p className="text-muted-foreground text-sm italic">{t("detail.noRuns")}</p>
      )}
    </section>
  );
}

export function SectionLabel({ children, count }: { children: React.ReactNode; count?: number }) {
  return (
    <h2 className="text-muted-foreground mb-2.5 flex items-center gap-2 text-xs font-semibold tracking-wider uppercase">
      {children}
      {count != null && count > 0 && (
        <span className="bg-muted rounded-full px-1.5 text-xs font-semibold tabular-nums">{count}</span>
      )}
    </h2>
  );
}

type StatTone = "default" | "ok" | "bad" | "warn" | "muted";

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
