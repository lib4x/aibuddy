import { useTranslation } from "react-i18next";
import { Cell, Pie, PieChart } from "recharts";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart";

import { modelMix } from "../data";

function formatTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(0)}K`;
  return String(n);
}

const chartConfig = modelMix.reduce<ChartConfig>((acc, item) => {
  acc[item.model] = { label: item.model, color: item.color };
  return acc;
}, {});

export function ModelDonut() {
  const { t } = useTranslation("analytics");
  const total = modelMix.reduce((sum, d) => sum + d.tokens, 0);

  return (
    <div className="col-span-12 lg:col-span-4">
      <Card className="h-full">
        <CardHeader>
          <div className="flex min-w-0 flex-col gap-0.5">
            <CardTitle className="text-base">{t("realtime.modelMix.title")}</CardTitle>
            <p className="text-muted-foreground text-xs">{t("realtime.modelMix.subtitle")}</p>
          </div>
        </CardHeader>
        <CardContent className="flex flex-1 flex-col gap-4">
          <ChartContainer config={chartConfig} className="mx-auto aspect-square h-[150px] shrink-0">
            <PieChart>
              <ChartTooltip content={<ChartTooltipContent hideLabel />} />
              <Pie data={modelMix} dataKey="tokens" nameKey="model" innerRadius={40} outerRadius={60} paddingAngle={2}>
                {modelMix.map((item) => (
                  <Cell key={item.model} fill={item.color} stroke="var(--color-background)" strokeWidth={2} />
                ))}
              </Pie>
            </PieChart>
          </ChartContainer>
          <div className="flex flex-1 flex-col justify-end gap-1.5 text-sm">
            {modelMix.map((item) => {
              const pct = ((item.tokens / total) * 100).toFixed(1);
              return (
                <div key={item.model} className="flex items-center justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-2">
                    <div className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: item.color }} />
                    <span className="text-foreground truncate text-xs">{item.model}</span>
                  </div>
                  <div className="text-muted-foreground flex shrink-0 items-center gap-2 text-[11px] tabular-nums">
                    <span>{formatTokens(item.tokens)}</span>
                    <span className="text-foreground font-medium">{pct}%</span>
                  </div>
                </div>
              );
            })}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
