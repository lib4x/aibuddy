import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { cn } from "@/lib/utils";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { useUsageSummary } from "@/hooks/queries/use-credit";

type ActivityMode = "daily" | "weekly" | "cumulative";

const DAYS = 7;
const WEEKS = 53;

/** Skin-neutral intensity ramp; empty is muted, busiest is the accent color. */
const LEVEL_CLASS = ["bg-muted", "bg-primary/25", "bg-primary/45", "bg-primary/70", "bg-primary"] as const;

/** 0–4 bucket of `value` relative to `peak`. */
function levelOf(value: number, peak: number): number {
  if (value <= 0 || peak <= 0) return 0;
  return Math.min(4, Math.ceil((value / peak) * 4));
}

/**
 * Per-cell levels for the chosen view over the same day grid:
 * - daily: each day vs the peak day
 * - weekly: every cell in a column shares that week's total (vs the peak week)
 * - cumulative: running total vs the grand total (fills up over time)
 */
function levelsFor(mode: ActivityMode, tokens: number[]): number[] {
  if (mode === "cumulative") {
    const total = tokens.reduce((s, v) => s + v, 0);
    let run = 0;
    return tokens.map((v) => {
      run += v;
      return levelOf(run, total);
    });
  }
  if (mode === "weekly") {
    const weekSums: number[] = [];
    for (let i = 0; i < tokens.length; i++) {
      const w = Math.floor(i / DAYS);
      weekSums[w] = (weekSums[w] ?? 0) + tokens[i];
    }
    const peakWeek = weekSums.reduce((m, v) => Math.max(m, v), 0);
    return tokens.map((_, i) => levelOf(weekSums[Math.floor(i / DAYS)] ?? 0, peakWeek));
  }
  const peakDay = tokens.reduce((m, v) => Math.max(m, v), 0);
  return tokens.map((v) => levelOf(v, peakDay));
}

/** Twelve short month labels ending with the current month (locale-aware). */
function lastTwelveMonths(locale: string): string[] {
  const fmt = new Intl.DateTimeFormat(locale, { month: "short" });
  const now = new Date();
  const out: string[] = [];
  for (let i = 11; i >= 0; i--) out.push(fmt.format(new Date(now.getFullYear(), now.getMonth() - i, 1)));
  return out;
}

/** GitHub-style token-activity heatmap over the last 53 weeks. */
export function ProfileHeatmap() {
  const { t, i18n } = useTranslation("settings");
  const { data } = useUsageSummary();
  const [mode, setMode] = useState<ActivityMode>("daily");

  const cells = useMemo(() => {
    const tokens = data?.daily.map((d) => d.tokens) ?? [];
    if (tokens.length === 0) return new Array<number>(WEEKS * DAYS).fill(0);
    return levelsFor(mode, tokens);
  }, [data, mode]);
  const months = useMemo(() => lastTwelveMonths(i18n.language), [i18n.language]);

  return (
    <div className="card rounded-xl px-5 py-4">
      <div className="mb-3 flex items-center justify-between gap-4">
        <p className="text-sm font-semibold">{t("profile.activity.title", "Token activity")}</p>
        <SegmentedControl<ActivityMode>
          size="sm"
          value={mode}
          onChange={setMode}
          options={[
            { value: "daily", label: t("profile.activity.daily", "Daily") },
            { value: "weekly", label: t("profile.activity.weekly", "Weekly") },
            { value: "cumulative", label: t("profile.activity.cumulative", "Total") },
          ]}
        />
      </div>
      <div className="overflow-x-auto">
        <div className="min-w-[560px] space-y-1.5">
          <div className="flex justify-between px-0.5">
            {months.map((m, i) => (
              <span key={`${m}-${i}`} className="text-muted-foreground text-xs">
                {m}
              </span>
            ))}
          </div>
          <div className="grid grid-flow-col grid-rows-[repeat(7,10px)] gap-[3px]">
            {cells.map((level, i) => (
              <div key={i} className={cn("size-2.5 rounded-sm", LEVEL_CLASS[level])} />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
