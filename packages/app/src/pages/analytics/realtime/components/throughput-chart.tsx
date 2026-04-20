import { useId } from "react";
import { useTranslation } from "react-i18next";
import { Area, AreaChart, XAxis, YAxis } from "recharts";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart";

import { throughputSeries } from "../data";

function formatTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${Math.round(n / 1_000)}K`;
  return String(n);
}

export function ThroughputChart() {
  const { t } = useTranslation("analytics");
  const rawId = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const startedGradId = `throughput-started-${rawId}`;
  const completedGradId = `throughput-completed-${rawId}`;
  const tokensGradId = `throughput-tokens-${rawId}`;

  const tasksConfig = {
    started: { label: t("realtime.throughput.started"), color: "var(--color-chart-2)" },
    completed: { label: t("realtime.throughput.completed"), color: "var(--color-chart-1)" },
    failed: { label: t("realtime.throughput.failed"), color: "var(--color-chart-5)" },
  } satisfies ChartConfig;

  const tokensConfig = {
    tokens: { label: t("realtime.throughput.tokens"), color: "var(--color-chart-3)" },
  } satisfies ChartConfig;

  const latest = throughputSeries[throughputSeries.length - 1];
  const tasksRate = latest.completed;
  const tokensRate = latest.tokens;

  return (
    <div className="col-span-12 lg:col-span-8">
      <Card className="h-full">
        <CardHeader>
          <div className="flex min-w-0 flex-col gap-0.5">
            <CardTitle className="text-base">{t("realtime.throughput.title")}</CardTitle>
            <p className="text-muted-foreground text-xs">{t("realtime.throughput.subtitle")}</p>
          </div>
        </CardHeader>
        <CardContent className="flex flex-1 flex-col gap-6">
          <Panel
            label={t("realtime.throughput.tasksSection")}
            rate={t("realtime.throughput.perMin", { rate: tasksRate })}
          >
            <ChartContainer config={tasksConfig} className="aspect-auto h-[140px] w-full xl:h-[180px] 2xl:h-[220px]">
              <AreaChart data={throughputSeries} margin={{ left: 6, right: 6, top: 4 }}>
                <defs>
                  <linearGradient id={startedGradId} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="var(--color-started)" stopOpacity={0.35} />
                    <stop offset="100%" stopColor="var(--color-started)" stopOpacity={0} />
                  </linearGradient>
                  <linearGradient id={completedGradId} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="var(--color-completed)" stopOpacity={0.4} />
                    <stop offset="100%" stopColor="var(--color-completed)" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <XAxis
                  dataKey="t"
                  axisLine={false}
                  tickLine={false}
                  tick={{ fontSize: 10 }}
                  interval={5}
                  minTickGap={24}
                />
                <YAxis axisLine={false} tickLine={false} tick={{ fontSize: 10 }} width={28} />
                <ChartTooltip content={<ChartTooltipContent />} />
                <Area
                  type="monotone"
                  dataKey="started"
                  stroke="var(--color-started)"
                  strokeWidth={2}
                  fill={`url(#${startedGradId})`}
                />
                <Area
                  type="monotone"
                  dataKey="completed"
                  stroke="var(--color-completed)"
                  strokeWidth={2}
                  fill={`url(#${completedGradId})`}
                />
                <Area
                  type="monotone"
                  dataKey="failed"
                  stroke="var(--color-failed)"
                  strokeWidth={2}
                  fill="var(--color-failed)"
                  fillOpacity={0.12}
                />
              </AreaChart>
            </ChartContainer>
          </Panel>

          <Panel
            label={t("realtime.throughput.tokensSection")}
            rate={t("realtime.throughput.perMin", { rate: formatTokens(tokensRate) })}
          >
            <ChartContainer config={tokensConfig} className="aspect-auto h-[140px] w-full xl:h-[180px] 2xl:h-[220px]">
              <AreaChart data={throughputSeries} margin={{ left: 6, right: 6, top: 4 }}>
                <defs>
                  <linearGradient id={tokensGradId} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="var(--color-tokens)" stopOpacity={0.35} />
                    <stop offset="100%" stopColor="var(--color-tokens)" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <XAxis
                  dataKey="t"
                  axisLine={false}
                  tickLine={false}
                  tick={{ fontSize: 10 }}
                  interval={5}
                  minTickGap={24}
                />
                <YAxis
                  axisLine={false}
                  tickLine={false}
                  tick={{ fontSize: 10 }}
                  width={36}
                  tickFormatter={formatTokens}
                />
                <ChartTooltip content={<ChartTooltipContent />} />
                <Area
                  type="monotone"
                  dataKey="tokens"
                  stroke="var(--color-tokens)"
                  strokeWidth={2}
                  fill={`url(#${tokensGradId})`}
                />
              </AreaChart>
            </ChartContainer>
          </Panel>
        </CardContent>
      </Card>
    </div>
  );
}

function Panel({ label, rate, children }: { label: string; rate: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-baseline justify-between">
        <h3 className="text-foreground text-xs font-medium tracking-wide uppercase">{label}</h3>
        <span className="text-muted-foreground text-xs tabular-nums">{rate}</span>
      </div>
      {children}
    </div>
  );
}
