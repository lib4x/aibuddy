import { useState } from "react";
import { Icon } from "@iconify/react";
import { useTranslation } from "react-i18next";
import { Bar, BarChart, Line, LineChart, XAxis } from "recharts";

import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart";

import { miniChartData, salesDataMonthly, salesDataYearly } from "../data";

type Range = "monthly" | "yearly";

const barChartConfig = {
  sales: { label: "Sales", color: "var(--color-chart-1)" },
  profit: { label: "Profit", color: "var(--color-chart-2)" },
} satisfies ChartConfig;

const miniChartConfig = {
  value: { label: "Sales", color: "var(--color-chart-1)" },
} satisfies ChartConfig;

export function OverviewSection() {
  const { t } = useTranslation("analytics");
  const [range, setRange] = useState<Range>("yearly");
  const salesData = range === "yearly" ? salesDataYearly : salesDataMonthly;

  const chartData = salesData.categories.map((cat, i) => ({
    name: String(cat),
    sales: salesData.series[0].data[i],
    profit: salesData.series[1].data[i],
  }));

  return (
    <div className="col-span-12 lg:col-span-8">
      <Card>
        <CardHeader>
          <div className="flex min-w-0 items-center justify-between gap-2">
            <CardTitle className="truncate text-base">{t("overview.salesOverview")}</CardTitle>
            <div className="bg-muted flex shrink-0 rounded-lg p-0.5">
              {(["monthly", "yearly"] as const).map((key) => (
                <button
                  key={key}
                  onClick={() => setRange(key)}
                  className={cn(
                    "cursor-pointer rounded-md px-3 py-1.5 text-xs font-medium transition-all",
                    range === key
                      ? "bg-background text-foreground shadow-sm"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {key === "monthly" ? t("overview.lastMonth") : t("overview.lastYear")}
                </button>
              ))}
            </div>
          </div>
        </CardHeader>
        <CardContent>
          <div className="flex flex-col gap-6 sm:flex-row">
            {/* Info panel */}
            <div className="flex shrink-0 flex-col items-center sm:items-start">
              <Icon icon="mdi:chart-pie" className="size-8 text-cyan-500" />
              <div className="mt-4">
                <div className="flex items-center gap-1">
                  <p className="text-foreground text-2xl font-semibold">$6,556.55</p>
                  <Button variant="ghost" size="icon-xs" className="rounded-full">
                    <Icon icon="mdi:refresh" className="size-4" />
                  </Button>
                </div>
                <p className="text-muted-foreground text-xs">{t("overview.thisMonth")}</p>
              </div>
              <div className="mt-3 flex items-center gap-2">
                <ChartContainer config={miniChartConfig} className="h-[60px] w-28">
                  <LineChart data={miniChartData}>
                    <Line type="monotone" dataKey="value" stroke="var(--color-value)" strokeWidth={2} dot={false} />
                  </LineChart>
                </ChartContainer>
                <div className="flex items-center gap-0.5">
                  <Icon icon="mdi:arrow-up" className="size-4 text-emerald-500" />
                  <p className="text-foreground text-sm">3.2%</p>
                </div>
              </div>
              <Button variant="outline" className="mt-8 gap-2 rounded-full">
                <Icon icon="mdi:download" className="size-4" />
                <span>{t("overview.downloadReport")}</span>
              </Button>
            </div>

            {/* Bar chart */}
            <ChartContainer config={barChartConfig} className="min-h-[255px] flex-1">
              <BarChart data={chartData} barGap={2}>
                <XAxis dataKey="name" axisLine={false} tickLine={false} tick={{ fontSize: 12 }} />
                <ChartTooltip content={<ChartTooltipContent />} />
                <Bar dataKey="sales" fill="var(--color-sales)" radius={[4, 4, 0, 0]} barSize={12} />
                <Bar dataKey="profit" fill="var(--color-profit)" radius={[4, 4, 0, 0]} barSize={12} />
              </BarChart>
            </ChartContainer>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
