import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts";

import { cn } from "@aibuddy/app/lib/utils";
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
import type { AdminTaskRunsByDay } from "@aibuddy/web-admin/contracts/admin.contract";
import { useAdminTaskRunsByDay } from "@aibuddy/web-admin/hooks/use-admin";

const RANGE_OPTIONS = [7, 14, 30] as const;
type Range = (typeof RANGE_OPTIONS)[number];

// Series colors aligned with the status badge palette (TASK_STATUS_META) so the
// chart and the list/detail status chips read as one visual language:
// completed=green (emerald-500), active=blue-500, aborted=muted (slate-400),
// failed=red (rose-500). Kept as literals — chart fills are fixed series colors.
const chartConfig = {
  completed: { label: "Completed", color: "#10b981" },
  active: { label: "Active", color: "#3b82f6" },
  aborted: { label: "Aborted", color: "#94a3b8" },
  failed: { label: "Failed", color: "#f43f5e" },
} satisfies ChartConfig;

/** Drop the year for short tick labels — chart range is always recent. */
function shortDay(day: string): string {
  return day.slice(5); // "MM-DD"
}

export function TasksByDayChart() {
  const { t } = useTranslation("admin");
  const [range, setRange] = useState<Range>(7);
  const { data, isLoading } = useAdminTaskRunsByDay(range);

  const chartData = useMemo(() => (data ?? []).map((d) => ({ ...d, dayShort: shortDay(d.day) })), [data]);

  const totals = useMemo(() => {
    if (!data) return null;
    return data.reduce(
      (acc, d) => {
        acc.completed += d.completed;
        acc.failed += d.failed;
        acc.aborted += d.aborted;
        acc.active += d.active;
        return acc;
      },
      { completed: 0, failed: 0, aborted: 0, active: 0 },
    );
  }, [data]);

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
        <div>
          <CardTitle className="text-base">{t("tasks.chart.title")}</CardTitle>
          {totals && (
            <p className="text-muted-foreground mt-1 text-xs">
              {t("tasks.chart.subtitle", {
                completed: totals.completed,
                failed: totals.failed,
                active: totals.active,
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
              {t("tasks.chart.range", { days: r })}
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
              <Bar dataKey="completed" stackId="s" fill="var(--color-completed)" radius={[0, 0, 0, 0]} />
              <Bar dataKey="active" stackId="s" fill="var(--color-active)" />
              <Bar dataKey="aborted" stackId="s" fill="var(--color-aborted)" />
              <Bar dataKey="failed" stackId="s" fill="var(--color-failed)" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ChartContainer>
        )}
      </CardContent>
    </Card>
  );
}

// Keep the type import live for IDE jump-to-type — the hook owns it at runtime.
export type { AdminTaskRunsByDay };
