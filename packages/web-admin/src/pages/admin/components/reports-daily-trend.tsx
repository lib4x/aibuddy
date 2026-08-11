import { useTranslation } from "react-i18next";
import { Bar, BarChart, ComposedChart, Line, XAxis, YAxis } from "recharts";

import { Card, CardContent, CardHeader, CardTitle } from "@aibuddy/app/components/ui/card";
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@aibuddy/app/components/ui/chart";

import type { DailyTaskTrend } from "../reports-data";

const chartConfig = {
  tasks: { label: "Tasks", color: "var(--color-chart-1)" },
  users: { label: "Users", color: "var(--color-chart-3)" },
} satisfies ChartConfig;

export function ReportsDailyTrend({ data }: { data: DailyTaskTrend[] }) {
  const { t } = useTranslation("admin");

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{t("reports.dailyTrend")}</CardTitle>
      </CardHeader>
      <CardContent>
        <ChartContainer config={chartConfig} className="aspect-auto h-[240px] w-full">
          <ComposedChart data={data}>
            <XAxis dataKey="date" axisLine={false} tickLine={false} tick={{ fontSize: 11 }} />
            <YAxis yAxisId="left" axisLine={false} tickLine={false} tick={{ fontSize: 11 }} width={35} />
            <YAxis
              yAxisId="right"
              orientation="right"
              axisLine={false}
              tickLine={false}
              tick={{ fontSize: 11 }}
              width={35}
            />
            <ChartTooltip content={<ChartTooltipContent />} />
            <Bar yAxisId="left" dataKey="tasks" fill="var(--color-tasks)" radius={[4, 4, 0, 0]} barSize={24} />
            <Line
              yAxisId="right"
              type="monotone"
              dataKey="users"
              stroke="var(--color-users)"
              strokeWidth={2}
              dot={{ r: 3 }}
            />
          </ComposedChart>
        </ChartContainer>
      </CardContent>
    </Card>
  );
}
