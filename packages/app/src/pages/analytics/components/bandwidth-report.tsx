import { Icon } from "@iconify/react";
import { useTranslation } from "react-i18next";
import { Area, AreaChart } from "recharts";

import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart";
import { Progress } from "@/components/ui/progress";

import { bandwidthChartData, bandwidthData } from "../data";
import { ActionMenu } from "./action-menu";

const chartConfig = {
  value: { label: "Traffic", color: "var(--color-chart-1)" },
} satisfies ChartConfig;

export function BandwidthReport() {
  const { t } = useTranslation("analytics");

  return (
    <Card>
      <CardHeader>
        <div className="flex min-w-0 items-center justify-between">
          <CardTitle className="text-base">{t("bandwidth.bandwidthReport")}</CardTitle>
          <ActionMenu />
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
          {bandwidthData.map((item) => (
            <div key={item.label} className="border-border rounded-lg border p-3">
              <div className="flex justify-between">
                <div>
                  <span className="text-foreground text-xl font-semibold">{item.value}</span>
                  <span className="text-muted-foreground ml-0.5 text-xs">{item.unit}</span>
                </div>
                <p className="text-muted-foreground text-xs">{item.label}</p>
              </div>
              <div className="mt-2.5">
                <Progress value={item.percentage} className={cn("h-1.5", item.progressColor)} />
              </div>
              <div className="text-muted-foreground mt-1.5 flex justify-between text-xs">
                <p>{t("bandwidth.monthlyTarget")}</p>
                <p>{item.percentage}%</p>
              </div>
            </div>
          ))}
        </div>

        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <p className="text-muted-foreground text-xs">{t("bandwidth.performance")}</p>
            <p className="text-foreground text-sm font-medium">3.2%</p>
            <Icon icon="mdi:arrow-up" className="size-4 text-emerald-500" />
          </div>
          <Button variant="link" className="h-auto p-0 text-xs">
            {t("bandwidth.downloadReport")}
          </Button>
        </div>
      </CardContent>

      <div className="px-2">
        <ChartContainer config={chartConfig} className="aspect-auto h-[180px] w-full">
          <AreaChart data={bandwidthChartData}>
            <defs>
              <linearGradient id="bandwidthGradient" x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor="var(--color-value)" stopOpacity={0.3} />
                <stop offset="95%" stopColor="var(--color-value)" stopOpacity={0} />
              </linearGradient>
            </defs>
            <ChartTooltip content={<ChartTooltipContent hideLabel />} />
            <Area
              type="monotone"
              dataKey="value"
              stroke="var(--color-value)"
              strokeWidth={2}
              fill="url(#bandwidthGradient)"
            />
          </AreaChart>
        </ChartContainer>
      </div>
    </Card>
  );
}
