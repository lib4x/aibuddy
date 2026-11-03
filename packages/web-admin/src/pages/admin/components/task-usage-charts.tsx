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
} from "@aibuddy/app/components/ui/chart";
import { Skeleton } from "@aibuddy/app/components/ui/skeleton";
import { useAdminTaskUsageOverview } from "@aibuddy/web-admin/hooks/use-admin-tasks";

import { formatTokens } from "./task-format";

export function TaskUsageCharts({ days, active }: { days: number; active: boolean }) {
  const { t, i18n } = useTranslation("admin");
  const query = useAdminTaskUsageOverview(days, active);
  const loading = query.isPending || query.isPlaceholderData;
  const error = query.isError && !query.data;
  const total = (query.data?.byDay ?? []).reduce((sum, row) => sum + row.totalTokens, 0);
  const config = {
    inputTokens: { label: t("tasks.usage.input"), color: "var(--color-chart-1)" },
    outputTokens: { label: t("tasks.usage.output"), color: "var(--color-chart-2)" },
    totalTokens: { label: t("tasks.usage.total"), color: "var(--color-chart-1)" },
  };
  const modelData = (query.data?.byModel ?? []).map((row) => ({ ...row, name: row.model ?? t("tasks.usage.unknown") }));
  function placeholder() {
    if (error)
      return (
        <div role="alert" className="flex h-full items-center justify-center gap-3 text-sm">
          <span>{t("tasks.overview.loadError")}</span>
          <Button variant="outline" size="sm" onClick={() => void query.refetch()}>
            {t("tasks.overview.retry")}
          </Button>
        </div>
      );
    if (loading)
      return (
        <div className="flex h-full flex-col justify-around gap-3 py-2" aria-hidden="true">
          {Array.from({ length: 5 }, (_, index) => (
            <Skeleton key={index} className="h-6 w-full" />
          ))}
        </div>
      );
    return (
      <p className="text-muted-foreground flex h-full items-center justify-center text-sm">{t("tasks.usage.empty")}</p>
    );
  }
  return (
    <>
      <Card className="gap-4 py-4">
        <CardHeader className="px-4">
          <CardTitle className="text-base">{t("tasks.usage.trend")}</CardTitle>
          <div className="text-muted-foreground min-h-4 text-xs">
            {loading ? (
              <Skeleton className="h-4 w-40" />
            ) : (
              t("tasks.usage.totalSummary", { total: formatTokens(total) })
            )}
          </div>
        </CardHeader>
        <CardContent className="px-4" aria-busy={query.isFetching}>
          <div className="h-56">
            {loading || error || total === 0 ? (
              placeholder()
            ) : (
              <ChartContainer config={config} className="aspect-auto h-full w-full">
                <BarChart data={query.data?.byDay} accessibilityLayer>
                  <CartesianGrid vertical={false} strokeDasharray="3 3" />
                  <XAxis
                    dataKey="day"
                    tickFormatter={(day: string) => day.slice(5)}
                    axisLine={false}
                    tickLine={false}
                    interval={days >= 30 ? 4 : days >= 14 ? 1 : 0}
                  />
                  <YAxis tickFormatter={formatTokens} width={48} axisLine={false} tickLine={false} />
                  <ChartTooltip
                    content={
                      <ChartTooltipContent
                        formatter={(value, name) => (
                          <div className="flex w-full justify-between gap-4">
                            <span>{config[name as keyof typeof config]?.label ?? name}</span>
                            <span className="font-medium tabular-nums">
                              {Number(value).toLocaleString(i18n.language)}
                            </span>
                          </div>
                        )}
                      />
                    }
                  />
                  <ChartLegend content={<ChartLegendContent />} />
                  <Bar
                    dataKey="inputTokens"
                    stackId="tokens"
                    fill="var(--color-inputTokens)"
                    isAnimationActive={false}
                  />
                  <Bar
                    dataKey="outputTokens"
                    stackId="tokens"
                    fill="var(--color-outputTokens)"
                    isAnimationActive={false}
                  />
                </BarChart>
              </ChartContainer>
            )}
          </div>
        </CardContent>
      </Card>
      <div className="lg:col-span-2">
        <Card className="gap-4 py-4">
          <CardHeader className="px-4">
            <CardTitle className="text-base">{t("tasks.usage.models")}</CardTitle>
            <p className="text-muted-foreground text-xs">{t("tasks.usage.modelScope")}</p>
          </CardHeader>
          <CardContent className="px-4" aria-busy={query.isFetching}>
            <div className="h-64">
              {loading || error || !modelData.length ? (
                placeholder()
              ) : (
                <ChartContainer config={config} className="aspect-auto h-full w-full">
                  <BarChart data={modelData} layout="vertical" accessibilityLayer margin={{ left: 0, right: 36 }}>
                    <CartesianGrid horizontal={false} strokeDasharray="3 3" />
                    <YAxis
                      type="category"
                      dataKey="name"
                      width={150}
                      tickLine={false}
                      axisLine={false}
                      tickFormatter={(name: string) => (name.length > 22 ? name.slice(0, 21) + "…" : name)}
                    />
                    <XAxis type="number" tickFormatter={formatTokens} axisLine={false} tickLine={false} />
                    <ChartTooltip
                      content={
                        <ChartTooltipContent
                          labelFormatter={(_label, payload) => payload?.[0]?.payload?.name}
                          formatter={(value, _name, item) => (
                            <div className="space-y-1">
                              <p>
                                {t("tasks.usage.total")}: {Number(value).toLocaleString(i18n.language)}
                              </p>
                              <p>{t("tasks.usage.taskCount", { count: item.payload.taskCount })}</p>
                            </div>
                          )}
                        />
                      }
                    />
                    <Bar
                      dataKey="totalTokens"
                      fill="var(--color-totalTokens)"
                      maxBarSize={20}
                      isAnimationActive={false}
                    />
                  </BarChart>
                </ChartContainer>
              )}
            </div>
          </CardContent>
        </Card>
      </div>
    </>
  );
}
