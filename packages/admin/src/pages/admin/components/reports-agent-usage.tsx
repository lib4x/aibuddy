import { useTranslation } from "react-i18next";
import { Bar, BarChart, XAxis, YAxis } from "recharts";

import { Card, CardContent, CardHeader, CardTitle } from "@aibuddy/app/components/ui/card";
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@aibuddy/app/components/ui/chart";

import type { AgentTypeUsage } from "../reports-data";

const chartConfig = {
  executions: { label: "Executions", color: "var(--color-chart-4)" },
} satisfies ChartConfig;

export function ReportsAgentUsage({ data }: { data: AgentTypeUsage[] }) {
  const { t } = useTranslation("admin");

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{t("reports.agentUsage")}</CardTitle>
      </CardHeader>
      <CardContent>
        <ChartContainer config={chartConfig} className="aspect-auto h-[240px] w-full">
          <BarChart data={data}>
            <XAxis dataKey="agentType" axisLine={false} tickLine={false} tick={{ fontSize: 11 }} />
            <YAxis axisLine={false} tickLine={false} tick={{ fontSize: 11 }} width={35} />
            <ChartTooltip content={<ChartTooltipContent />} />
            <Bar dataKey="executions" fill="var(--color-executions)" radius={[4, 4, 0, 0]} barSize={32} />
          </BarChart>
        </ChartContainer>
      </CardContent>
    </Card>
  );
}
