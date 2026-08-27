import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts";

import { Card, CardContent, CardHeader, CardTitle } from "@aibuddy/app/components/ui/card";
import {
  ChartContainer,
  ChartLegend,
  ChartLegendContent,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@aibuddy/app/components/ui/chart";
import { Skeleton } from "@aibuddy/app/components/ui/skeleton";
import { cn } from "@aibuddy/app/lib/utils";
import type { AdminScheduleRunsByDay } from "@aibuddy/web-admin/contracts/admin.contract";
import { useAdminScheduleRunsByDay } from "@aibuddy/web-admin/hooks/use-admin";

const RANGE_OPTIONS = [7, 14, 30] as const;
type Range = (typeof RANGE_OPTIONS)[number];

const chartConfig = {
  success: { label: "Success", color: "var(--color-chart-1)" },
  failed: { label: "Failed", color: "var(--color-chart-5)" },
  skipped_quota: { label: "Skipped (quota)", color: "var(--color-chart-3)" },
  skipped_disabled: { label: "Skipped (disabled)", color: "var(--color-chart-2)" },
} satisfies ChartConfig;

/** Drop the year for short tick labels — chart range is always recent. */
function shortDay(day: string): string {
  return day.slice(5); // "MM-DD"
}

export function RunsByDayChart() {
  const { t } = useTranslation("admin");
  const [range, setRange] = useState<Range>(7);
  const { data, isLoading } = useAdminScheduleRunsByDay(range);

  const chartData = useMemo(() => (data ?? []).map((d) => ({ ...d, dayShort: shortDay(d.day) })), [data]);

  const totals = useMemo(() => {
    if (!data) return null;
    return data.reduce(
      (acc, d) => {
        acc.success += d.success;
        acc.failed += d.failed;
        acc.skipped_quota += d.skipped_quota;
        acc.skipped_disabled += d.skipped_disabled;
        return acc;
      },
      { success: 0, failed: 0, skipped_quota: 0, skipped_disabled: 0 },
    );
  }, [data]);

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
        <div>
          <CardTitle className="text-base">{t("schedules.chart.title")}</CardTitle>
          {totals && (
            <p className="text-muted-foreground mt-1 text-xs">
              {t("schedules.chart.subtitle", {
                success: totals.success,
                failed: totals.failed,
                skipped: totals.skipped_quota + totals.skipped_disabled,
              })}
            </p>
          )}
        </div>
        <div className="bg-secondary inline-flex rounded-md p-0.5">
          {RANGE_OPTIONS.map((r) => (
            <button
              key={r}
              onClick={() => setRange(r)}
              className={cn(
                "rounded px-2 py-1 text-xs font-medium transition-all",
                range === r
                  ? "bg-popover text-popover-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {t("schedules.chart.range", { days: r })}
            </button>
          ))}
        </div>
      </CardHeader>
      <CardContent>
        {isLoading ? (
          <Skeleton className="h-[220px] w-full" />
        ) : (
          <ChartContainer config={chartConfig} className="aspect-auto h-[220px] w-full">
            <BarChart data={chartData}>
              <CartesianGrid vertical={false} strokeDasharray="3 3" />
              <XAxis
                dataKey="dayShort"
                axisLine={false}
                tickLine={false}
                tick={{ fontSize: 11 }}
                interval={range >= 30 ? 4 : range >= 14 ? 1 : 0}
              />
              <YAxis axisLine={false} tickLine={false} tick={{ fontSize: 11 }} width={32} allowDecimals={false} />
              <ChartTooltip content={<ChartTooltipContent />} />
              <ChartLegend content={<ChartLegendContent />} />
              <Bar dataKey="success" stackId="s" fill="var(--color-success)" radius={[0, 0, 0, 0]} />
              <Bar dataKey="skipped_disabled" stackId="s" fill="var(--color-skipped_disabled)" />
              <Bar dataKey="skipped_quota" stackId="s" fill="var(--color-skipped_quota)" />
              <Bar dataKey="failed" stackId="s" fill="var(--color-failed)" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ChartContainer>
        )}
      </CardContent>
    </Card>
  );
}

// Suppress "unused" lint when AdminScheduleRunsByDay isn't referenced directly — the
// hook owns the type at runtime. Keep the import for IDE jump-to-type.
export type { AdminScheduleRunsByDay };
