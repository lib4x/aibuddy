/**
 * Shared visual primitives for the schedule pages — the progress ring, the
 * last-run status pill, and the timezone-aware clock formatter. Kept together
 * so the list hero and the detail focal band render identical signals.
 */

import { useTranslation } from "react-i18next";

import type { CronPreset, CronPresetData, ScheduleLastStatus } from "@aibuddy/common";

import { cn } from "@/lib/utils";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

// One cadence period in ms — how long between two fires. Used only to draw the
// ring's fill (how far into the current cycle we are), never for scheduling.
const KNOWN_PERIOD_MS: Partial<Record<CronPreset, number>> = {
  hourly: 3_600_000,
  daily: 86_400_000,
  weekly: 604_800_000,
  monthly: 2_592_000_000, // ~30d, good enough for a progress arc
};

function cadencePeriodMs(
  preset: CronPreset,
  data: CronPresetData,
  nextRunAt: number,
  lastRunAt: number | null | undefined,
): number {
  if (preset === "interval") return Math.max(1, data.intervalMinutes ?? 30) * 60_000;
  const known = KNOWN_PERIOD_MS[preset];
  if (known) return known;
  // custom: infer the period from the gap between last and next fire, else assume daily.
  if (lastRunAt && nextRunAt > lastRunAt) return nextRunAt - lastRunAt;
  return 86_400_000;
}

/**
 * Countdown ring — a circular progress arc that fills as the schedule
 * approaches its next fire (empty just after a run, full at fire time). No
 * center label: the precise time always sits as text beside it.
 */
export function ScheduleRing({
  preset,
  data,
  nextRunAt,
  lastRunAt,
  size = 44,
  className,
}: {
  preset: CronPreset;
  data: CronPresetData;
  nextRunAt: number;
  lastRunAt?: number | null;
  size?: number;
  className?: string;
}) {
  const period = cadencePeriodMs(preset, data, nextRunAt, lastRunAt);
  const remaining = nextRunAt - Date.now();
  const elapsed = remaining <= 0 ? 1 : remaining >= period ? 0 : (period - remaining) / period;

  const r = (size - 4) / 2;
  const circumference = 2 * Math.PI * r;
  const center = size / 2;

  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className={cn("shrink-0", className)} aria-hidden>
      <circle cx={center} cy={center} r={r} fill="none" strokeWidth={3} className="stroke-border" />
      <circle
        cx={center}
        cy={center}
        r={r}
        fill="none"
        strokeWidth={3}
        strokeLinecap="round"
        className="stroke-primary"
        strokeDasharray={circumference}
        strokeDashoffset={circumference * (1 - elapsed)}
        transform={`rotate(-90 ${center} ${center})`}
      />
    </svg>
  );
}

/**
 * Last-run signal. Only the states that need attention get a tinted pill
 * (running, failed); success / skipped / never stay as quiet muted text —
 * color means "look here".
 */
export function ScheduleStatusPill({
  status,
  error,
}: {
  status: ScheduleLastStatus | null | undefined;
  error?: string | null;
}) {
  const { t } = useTranslation("schedule");

  if (!status) return <span className="text-muted-foreground">{t("list.lastNever")}</span>;

  if (status === "running") {
    return <Pill className="bg-sky-500/10 text-sky-600 dark:text-sky-400">{t("list.status.running")}</Pill>;
  }

  if (status === "failed") {
    const pill = <Pill className="bg-destructive/10 text-destructive">{t("list.lastFailed")}</Pill>;
    if (!error) return pill;
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <span className="cursor-help">{pill}</span>
        </TooltipTrigger>
        <TooltipContent className="max-w-sm break-words" side="bottom">
          {error}
        </TooltipContent>
      </Tooltip>
    );
  }

  if (status === "success") return <span className="text-muted-foreground">{t("list.lastOk")}</span>;

  return <span className="text-muted-foreground">{t(`list.status.${status}`)}</span>;
}

function Pill({ className, children }: { className?: string; children: React.ReactNode }) {
  return (
    <span className={cn("inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium", className)}>
      {children}
    </span>
  );
}

/** Compact, timezone-aware clock — "8/7/26, 2:30 PM" / "2026/8/7 14:30". */
export function formatScheduleTime(ms: number, timezone: string, lang: string): string {
  return new Intl.DateTimeFormat(lang, { dateStyle: "short", timeStyle: "short", timeZone: timezone }).format(
    new Date(ms),
  );
}
