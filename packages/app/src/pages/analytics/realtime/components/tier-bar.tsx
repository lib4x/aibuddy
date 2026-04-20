import { useTranslation } from "react-i18next";
import { Bar, BarChart, XAxis, YAxis } from "recharts";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart";

import { tierBar } from "../data";

export function TierBar() {
  const { t } = useTranslation("analytics");

  const chartConfig = {
    running: { label: t("realtime.tierBar.running"), color: "var(--color-chart-1)" },
    queued: { label: t("realtime.tierBar.queued"), color: "var(--color-chart-4)" },
    completed: { label: t("realtime.tierBar.completedHour"), color: "var(--color-chart-3)" },
  } satisfies ChartConfig;

  return (
    <div className="col-span-12 lg:col-span-4">
      <Card className="h-full">
        <CardHeader>
          <CardTitle className="text-base">{t("realtime.tierBar.title")}</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-1 flex-col">
          <ChartContainer config={chartConfig} className="aspect-auto min-h-[220px] w-full flex-1">
            <BarChart data={tierBar} margin={{ left: 4, right: 4, top: 8 }}>
              <XAxis dataKey="tier" axisLine={false} tickLine={false} tick={{ fontSize: 12 }} />
              <YAxis axisLine={false} tickLine={false} tick={{ fontSize: 11 }} width={28} />
              <ChartTooltip content={<ChartTooltipContent />} />
              <Bar dataKey="running" stackId="a" fill="var(--color-running)" radius={[0, 0, 0, 0]} barSize={28} />
              <Bar dataKey="queued" stackId="a" fill="var(--color-queued)" radius={[0, 0, 0, 0]} barSize={28} />
              <Bar dataKey="completed" stackId="a" fill="var(--color-completed)" radius={[4, 4, 0, 0]} barSize={28} />
            </BarChart>
          </ChartContainer>
        </CardContent>
      </Card>
    </div>
  );
}
