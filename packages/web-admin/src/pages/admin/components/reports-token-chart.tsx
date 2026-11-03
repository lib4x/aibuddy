import { useTranslation } from "react-i18next";
import { Area, AreaChart, XAxis, YAxis } from "recharts";

import { Card, CardContent, CardHeader, CardTitle } from "@aibuddy/app/components/ui/card";
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@aibuddy/app/components/ui/chart";

import type { HourlyTokenUsage } from "../reports-data";

const chartConfig = {
  input: { label: "Input Tokens", color: "var(--color-chart-1)" },
  output: { label: "Output Tokens", color: "var(--color-chart-2)" },
} satisfies ChartConfig;

function formatTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(0)}K`;
  return String(n);
}

export function ReportsTokenChart({ data }: { data: HourlyTokenUsage[] }) {
  const { t } = useTranslation("admin");
  const sparse = data.length > 0 && data.length <= 6;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{t("reports.tokenUsageTrend")}</CardTitle>
      </CardHeader>
      <CardContent>
        {data.length === 0 ? (
          <div className="text-muted-foreground flex h-[280px] items-center justify-center text-sm">
            {t("reports.noData")}
          </div>
        ) : (
          <ChartContainer config={chartConfig} className="aspect-auto h-[280px] w-full">
            <AreaChart data={data}>
              <defs>
                <linearGradient id="inputGradient" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="var(--color-input)" stopOpacity={0.3} />
                  <stop offset="95%" stopColor="var(--color-input)" stopOpacity={0} />
                </linearGradient>
                <linearGradient id="outputGradient" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="var(--color-output)" stopOpacity={0.3} />
                  <stop offset="95%" stopColor="var(--color-output)" stopOpacity={0} />
                </linearGradient>
              </defs>
              <XAxis dataKey="hour" axisLine={false} tickLine={false} tick={{ fontSize: 11 }} interval={2} />
              <YAxis
                axisLine={false}
                tickLine={false}
                tick={{ fontSize: 11 }}
                tickFormatter={formatTokens}
                width={45}
              />
              <ChartTooltip content={<ChartTooltipContent />} />
              <Area
                type="monotone"
                dataKey="input"
                stroke="var(--color-input)"
                strokeWidth={2}
                fill="url(#inputGradient)"
                dot={sparse ? { r: 3, fill: "var(--color-chart-1)", strokeWidth: 0 } : false}
                activeDot={{ r: 4, strokeWidth: 0 }}
              />
              <Area
                type="monotone"
                dataKey="output"
                stroke="var(--color-output)"
                strokeWidth={2}
                fill="url(#outputGradient)"
                dot={sparse ? { r: 3, fill: "var(--color-chart-2)", strokeWidth: 0 } : false}
                activeDot={{ r: 4, strokeWidth: 0 }}
              />
            </AreaChart>
          </ChartContainer>
        )}
      </CardContent>
    </Card>
  );
}
