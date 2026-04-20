import { useTranslation } from "react-i18next";
import { Bar, BarChart, XAxis, YAxis } from "recharts";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart";

import { toolMix } from "../data";

const chartConfig = {
  calls: { label: "Calls", color: "var(--color-chart-2)" },
} satisfies ChartConfig;

export function ToolMixChart() {
  const { t } = useTranslation("analytics");

  return (
    <div className="col-span-12 lg:col-span-4">
      <Card className="h-full">
        <CardHeader>
          <div className="flex min-w-0 flex-col gap-0.5">
            <CardTitle className="text-base">{t("realtime.toolMix.title")}</CardTitle>
            <p className="text-muted-foreground text-xs">{t("realtime.toolMix.subtitle")}</p>
          </div>
        </CardHeader>
        <CardContent className="flex flex-1 flex-col">
          <ChartContainer config={chartConfig} className="aspect-auto min-h-[240px] w-full flex-1">
            <BarChart data={toolMix} layout="vertical" margin={{ left: 4, right: 12 }}>
              <XAxis type="number" hide />
              <YAxis
                type="category"
                dataKey="tool"
                axisLine={false}
                tickLine={false}
                tick={{ fontSize: 11 }}
                width={96}
              />
              <ChartTooltip content={<ChartTooltipContent />} />
              <Bar dataKey="calls" fill="var(--color-calls)" radius={[0, 4, 4, 0]} barSize={14} />
            </BarChart>
          </ChartContainer>
        </CardContent>
      </Card>
    </div>
  );
}
