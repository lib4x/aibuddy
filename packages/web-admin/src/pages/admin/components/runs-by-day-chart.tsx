import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Bar, CartesianGrid, ComposedChart, Line, XAxis, YAxis } from "recharts";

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
import { cn } from "@aibuddy/app/lib/utils";
import { useAdminScheduleRunsByDay } from "@aibuddy/web-admin/hooks/use-admin";

import { computeScheduleHealth } from "./schedule-health";

const RANGE_OPTIONS = [7, 14, 30] as const;

export function RunsByDayChart({ active = true }: { active?: boolean }) {
  const { t, i18n } = useTranslation("admin");
  const [range, setRange] = useState<number>(7);
  const query = useAdminScheduleRunsByDay(range, active);
  const data = query.data;
  const loading = query.isPending || query.isPlaceholderData;
  const totals = computeScheduleHealth(data ?? []);
  const formatPercent = (value: number) =>
    new Intl.NumberFormat(i18n.language, { maximumFractionDigits: 1 }).format(value) + "%";
  const config = {
    success: { label: t("schedules.status.success"), color: "var(--color-chart-1)" },
    failed: { label: t("schedules.status.failed"), color: "var(--color-chart-5)" },
    skipped_quota: { label: t("schedules.status.skipped_quota"), color: "var(--color-chart-3)" },
    skipped_disabled: { label: t("schedules.status.skipped_disabled"), color: "var(--color-chart-2)" },
    successRate: { label: t("schedules.health.successRate"), color: "var(--color-chart-4)" },
  } satisfies ChartConfig;
  const chartData = (data ?? []).map((day) => ({
    ...day,
    dayShort: day.day.slice(5),
    successRate: computeScheduleHealth([day]).successRate,
  }));
  const metrics = [
    {
      label: t("schedules.health.successRate"),
      value: totals.successRate == null ? "—" : formatPercent(totals.successRate),
    },
    { label: t("schedules.health.attempts"), value: totals.success + totals.failed },
    { label: t("schedules.health.failures"), value: totals.failed },
    { label: t("schedules.health.quotaSkips"), value: totals.skippedQuota },
  ];
  return (
    <Card className="gap-4 py-4">
      <CardHeader className="flex flex-wrap items-center justify-between gap-3 px-4 sm:flex-row">
        <div>
          <CardTitle className="text-base">{t("schedules.health.title")}</CardTitle>
          <p className="text-muted-foreground mt-1 text-xs">{t("schedules.health.scope", { days: range })}</p>
        </div>
        <div className="bg-secondary inline-flex shrink-0 rounded-md p-0.5" aria-label={t("schedules.health.range")}>
          {RANGE_OPTIONS.map((days) => (
            <button
              type="button"
              key={days}
              aria-pressed={range === days}
              onClick={() => setRange(days)}
              className={cn(
                "rounded-sm px-2 py-1 text-xs font-medium",
                range === days
                  ? "bg-popover text-popover-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {t("schedules.chart.range", { days })}
            </button>
          ))}
        </div>
      </CardHeader>
      <CardContent className="space-y-3 px-4" aria-busy={query.isFetching}>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {metrics.map((metric) => (
            <div key={metric.label} className="space-y-1">
              <p className="text-muted-foreground text-xs">{metric.label}</p>
              <p className="flex h-7 items-center text-xl font-semibold tabular-nums">
                {loading ? (
                  <Skeleton className="h-6 w-20" />
                ) : query.isError ? (
                  "—"
                ) : typeof metric.value === "number" ? (
                  metric.value.toLocaleString(i18n.language)
                ) : (
                  metric.value
                )}
              </p>
            </div>
          ))}
        </div>
        <div className="h-56">
          {query.isError ? (
            <div role="alert" className="flex h-full items-center justify-center gap-3 text-sm">
              <span>{t("schedules.overview.loadError")}</span>
              <Button variant="outline" size="sm" onClick={() => void query.refetch()}>
                {t("schedules.overview.retry")}
              </Button>
            </div>
          ) : loading ? (
            <div className="flex h-full flex-col gap-3" aria-hidden="true">
              <div className="flex flex-1 items-end gap-3 border-b px-10 pb-2">
                {Array.from({ length: 7 }, (_, index) => (
                  <Skeleton key={index} className="h-3/4 flex-1 rounded-sm" />
                ))}
              </div>
              <div className="flex justify-center gap-4">
                {Array.from({ length: 4 }, (_, index) => (
                  <Skeleton key={index} className="h-3 w-16" />
                ))}
              </div>
            </div>
          ) : (
            <>
              {(data ?? []).every((day) => day.total === 0) ? (
                <p className="text-muted-foreground flex h-56 items-center justify-center text-sm">
                  {t("schedules.health.empty")}
                </p>
              ) : (
                <ChartContainer config={config} className="aspect-auto h-56 w-full">
                  <ComposedChart data={chartData} accessibilityLayer>
                    <CartesianGrid vertical={false} strokeDasharray="3 3" />
                    <XAxis
                      dataKey="dayShort"
                      axisLine={false}
                      tickLine={false}
                      interval={range >= 30 ? 4 : range >= 14 ? 1 : 0}
                    />
                    <YAxis yAxisId="count" axisLine={false} tickLine={false} width={40} allowDecimals={false} />
                    <YAxis
                      yAxisId="rate"
                      orientation="right"
                      domain={[0, 100]}
                      tickFormatter={(value: number) => value + "%"}
                      axisLine={false}
                      tickLine={false}
                      width={45}
                    />
                    <ChartTooltip
                      content={
                        <ChartTooltipContent
                          labelFormatter={(_label, payload) => payload?.[0]?.payload?.day}
                          formatter={(value, name, item) => (
                            <div className="flex w-full justify-between gap-4">
                              <span className="text-muted-foreground">
                                {config[name as keyof typeof config]?.label ?? name}
                              </span>
                              <span className="font-medium tabular-nums">
                                {item.dataKey === "successRate"
                                  ? formatPercent(Number(value))
                                  : Number(value).toLocaleString(i18n.language)}
                              </span>
                            </div>
                          )}
                        />
                      }
                    />
                    <ChartLegend content={<ChartLegendContent />} />
                    <Bar
                      isAnimationActive={false}
                      yAxisId="count"
                      dataKey="success"
                      stackId="runs"
                      fill="var(--color-success)"
                    />
                    <Bar
                      isAnimationActive={false}
                      yAxisId="count"
                      dataKey="skipped_disabled"
                      stackId="runs"
                      fill="var(--color-skipped_disabled)"
                    />
                    <Bar
                      isAnimationActive={false}
                      yAxisId="count"
                      dataKey="skipped_quota"
                      stackId="runs"
                      fill="var(--color-skipped_quota)"
                    />
                    <Bar
                      isAnimationActive={false}
                      yAxisId="count"
                      dataKey="failed"
                      stackId="runs"
                      fill="var(--color-failed)"
                    />
                    <Line
                      isAnimationActive={false}
                      yAxisId="rate"
                      dataKey="successRate"
                      type="linear"
                      stroke="var(--color-successRate)"
                      strokeWidth={2}
                      dot={{ r: 3 }}
                      connectNulls={false}
                    />
                  </ComposedChart>
                </ChartContainer>
              )}
            </>
          )}
        </div>
        <p className="text-muted-foreground text-xs">{t("schedules.health.definition")}</p>
      </CardContent>
    </Card>
  );
}
