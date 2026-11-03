import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts";

import { Button } from "@aibuddy/app/components/ui/button";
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

export function TasksByDayChart({ active = true, days }: { active?: boolean; days: number }) {
  const { t } = useTranslation("admin");
  const range = days;
  const query = useAdminTaskRunsByDay(range, active);
  const { data } = query;
  const loading = query.isPending || query.isPlaceholderData;
  const localizedConfig = Object.fromEntries(
    Object.entries(chartConfig).map(([key, value]) => [key, { ...value, label: t("tasks.chart.series." + key) }]),
  ) satisfies ChartConfig;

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
    <Card className="gap-4 py-4">
      <CardHeader className="flex flex-wrap items-center justify-between gap-3 px-4">
        <div>
          <CardTitle className="text-base">{t("tasks.chart.title")}</CardTitle>
          <p className="text-muted-foreground mt-1 min-h-4 text-xs">
            {loading ? (
              <Skeleton className="h-4 w-56" />
            ) : totals ? (
              t("tasks.chart.subtitle", {
                completed: totals.completed,
                failed: totals.failed,
                active: totals.active,
              })
            ) : (
              "—"
            )}
          </p>
        </div>
      </CardHeader>
      <CardContent className="px-4" aria-busy={query.isFetching}>
        {query.isError && !data ? (
          <div role="alert" className="flex h-56 items-center justify-center gap-3 text-sm">
            <span>{t("tasks.overview.loadError")}</span>
            <Button variant="outline" size="sm" onClick={() => void query.refetch()}>
              {t("tasks.overview.retry")}
            </Button>
          </div>
        ) : loading ? (
          <div className="flex h-56 flex-col gap-3" aria-hidden="true">
            <div className="flex flex-1 items-end gap-3 border-b px-8 pb-2">
              {Array.from({ length: 7 }, (_, index) => (
                <Skeleton key={index} className="h-3/4 flex-1 rounded-sm" />
              ))}
            </div>
            <div className="flex justify-center gap-3">
              {Array.from({ length: 4 }, (_, index) => (
                <Skeleton key={index} className="h-3 w-14" />
              ))}
            </div>
          </div>
        ) : (
          <ChartContainer config={localizedConfig} className="aspect-auto h-56 w-full">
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
              <Bar
                isAnimationActive={false}
                dataKey="completed"
                stackId="s"
                fill="var(--color-completed)"
                radius={[0, 0, 0, 0]}
              />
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
