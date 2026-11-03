import { useTranslation } from "react-i18next";
import { Bar, BarChart, XAxis, YAxis } from "recharts";

import { Card, CardContent, CardHeader, CardTitle } from "@aibuddy/app/components/ui/card";
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@aibuddy/app/components/ui/chart";

import type { ModelDistribution } from "../reports-data";

function formatTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(0)}K`;
  return String(n);
}

const chartConfig = {
  tokens: { label: "Tokens", color: "var(--color-chart-1)" },
  tasks: { label: "Tasks", color: "var(--color-chart-2)" },
} satisfies ChartConfig;

export function ReportsModelDistribution({ data }: { data: ModelDistribution[] }) {
  const { t } = useTranslation("admin");

  const totalTokens = data.reduce((sum, d) => sum + d.tokens, 0);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{t("reports.modelDistribution")}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {data.length === 0 ? (
          <div className="text-muted-foreground flex h-40 items-center justify-center text-sm">
            {t("reports.noData")}
          </div>
        ) : (
          <>
            {/* Horizontal bar chart — tokens by model */}
            <ChartContainer
              config={chartConfig}
              className="aspect-auto w-full"
              style={{ height: Math.max(data.length * 44, 80) }}
            >
              <BarChart data={data} layout="vertical" barGap={2}>
                <XAxis
                  type="number"
                  axisLine={false}
                  tickLine={false}
                  tick={{ fontSize: 11 }}
                  tickFormatter={formatTokens}
                />
                <YAxis
                  type="category"
                  dataKey="model"
                  axisLine={false}
                  tickLine={false}
                  tick={{ fontSize: 11 }}
                  width={120}
                />
                <ChartTooltip content={<ChartTooltipContent />} />
                <Bar dataKey="tokens" fill="var(--color-tokens)" radius={[0, 4, 4, 0]} barSize={16} />
              </BarChart>
            </ChartContainer>

            {/* Percentage breakdown list */}
            <div className="space-y-2">
              {data.map((item) => {
                const pct = ((item.tokens / totalTokens) * 100).toFixed(1);
                return (
                  <div key={item.model} className="flex items-center justify-between text-sm">
                    <div className="flex items-center gap-2">
                      <div className="size-2.5 rounded-full" style={{ backgroundColor: item.color }} />
                      <span className="text-foreground">{item.model}</span>
                    </div>
                    <div className="text-muted-foreground flex items-center gap-3 text-xs">
                      <span>{item.tasks} tasks</span>
                      <span className="font-medium">{pct}%</span>
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
