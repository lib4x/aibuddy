import { useTranslation } from "react-i18next";
import { Area, AreaChart, CartesianGrid, ReferenceLine, XAxis, YAxis } from "recharts";

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ChartContainer, ChartLegend, ChartLegendContent, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart";
import type { AdminTaskStep } from "@/contracts/admin.contract";
import type { TaskBudgetSnapshot } from "@zapvol/common";

import { formatTokens } from "../task-format";

/** Per-step token trend. Areas are overlaid (not stacked) because `cacheRead` is
 *  a subset of `input` — the gap between them is the freshly-processed (uncached)
 *  prompt that step actually paid for. Steps arrive chronologically, so the x
 *  axis is the render position (1..N), not the per-turn `stepIndex`. */
export function TokenTrendChart({
  steps,
  loading,
  budget,
}: {
  steps: AdminTaskStep[] | undefined;
  loading: boolean;
  budget: TaskBudgetSnapshot | null;
}) {
  const { t } = useTranslation("admin");

  const chartConfig = {
    input: { label: t("tasks.detail.chart.input"), color: "var(--color-chart-1)" },
    cacheRead: { label: t("tasks.detail.chart.cacheRead"), color: "var(--color-chart-4)" },
    output: { label: t("tasks.detail.chart.output"), color: "var(--color-chart-2)" },
  } satisfies ChartConfig;

  // A trend needs at least two points; tasks with no telemetry skip the card.
  if (!loading && (!steps || steps.length < 2)) return null;

  const data = (steps ?? []).map((s, i) => ({
    step: i + 1,
    input: s.inputTokens,
    cacheRead: s.cacheReadTokens,
    output: s.outputTokens,
  }));

  // Compaction trigger mapped onto the input axis (= trigger + system + tools overhead).
  // Only drawn once usage gets within range of it — a far-off line at ~150k would squash
  // the input series to the floor and bury the actual trend.
  const maxInput = data.reduce((m, d) => Math.max(m, d.input), 0);
  const compactionLine = budget ? budget.trigger + budget.instructionsTokens + budget.toolsTokens : null;
  const showCompactionLine = compactionLine != null && maxInput >= compactionLine * 0.4;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{t("tasks.detail.chart.title")}</CardTitle>
        <CardDescription>{t("tasks.detail.chart.subtitle")}</CardDescription>
      </CardHeader>
      <CardContent>
        {loading ? (
          <div className="bg-muted/30 h-[260px] w-full animate-pulse rounded-lg" />
        ) : (
          <ChartContainer config={chartConfig} className="aspect-auto h-[260px] w-full">
            <AreaChart data={data} margin={{ left: 4, right: 8, top: 8 }}>
              <defs>
                <linearGradient id="tokenInput" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="var(--color-input)" stopOpacity={0.25} />
                  <stop offset="95%" stopColor="var(--color-input)" stopOpacity={0} />
                </linearGradient>
                <linearGradient id="tokenCache" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="var(--color-cacheRead)" stopOpacity={0.3} />
                  <stop offset="95%" stopColor="var(--color-cacheRead)" stopOpacity={0} />
                </linearGradient>
                <linearGradient id="tokenOutput" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="var(--color-output)" stopOpacity={0.3} />
                  <stop offset="95%" stopColor="var(--color-output)" stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid vertical={false} strokeDasharray="3 3" />
              {showCompactionLine && compactionLine != null && (
                <ReferenceLine
                  y={compactionLine}
                  stroke="var(--color-chart-5)"
                  strokeDasharray="4 4"
                  strokeWidth={1.5}
                  label={{
                    value: t("tasks.detail.chart.compactionLine"),
                    position: "insideTopRight",
                    fontSize: 10,
                    fill: "var(--color-chart-5)",
                  }}
                />
              )}
              <XAxis
                dataKey="step"
                axisLine={false}
                tickLine={false}
                tick={{ fontSize: 11 }}
                minTickGap={24}
                tickFormatter={(v) => `#${v}`}
              />
              <YAxis axisLine={false} tickLine={false} tick={{ fontSize: 11 }} tickFormatter={formatTokens} width={45} />
              <ChartTooltip
                content={
                  <ChartTooltipContent
                    // ChartTooltipContent's `value` arg resolves to a series label for a
                    // numeric x-axis, so read the real step number off the data payload.
                    labelFormatter={(_label, payload) =>
                      t("tasks.detail.chart.step", { n: payload?.[0]?.payload?.step })
                    }
                  />
                }
              />
              <Area type="monotone" dataKey="input" stroke="var(--color-input)" strokeWidth={2} fill="url(#tokenInput)" />
              <Area
                type="monotone"
                dataKey="cacheRead"
                stroke="var(--color-cacheRead)"
                strokeWidth={2}
                fill="url(#tokenCache)"
              />
              <Area
                type="monotone"
                dataKey="output"
                stroke="var(--color-output)"
                strokeWidth={2}
                fill="url(#tokenOutput)"
              />
              <ChartLegend content={<ChartLegendContent />} />
            </AreaChart>
          </ChartContainer>
        )}
      </CardContent>
    </Card>
  );
}
