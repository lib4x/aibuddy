import { useTranslation } from "react-i18next";
import { Area, AreaChart, Bar, BarChart, CartesianGrid, ComposedChart, Line, XAxis, YAxis } from "recharts";

import type { EvaluationStepBin } from "@aibuddy/common";
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@aibuddy/app/components/ui/chart";

import { buildMilestoneProgress, type LongHorizonRun } from "./run-sample";

const mmdd = (iso: string): string => iso.slice(5).replace("-", "/");

export interface SparkPoint {
  date: string;
  /** null = no data that day (gap in the line) */
  value: number | null;
}

/* ------------------- 单个核心指标的按天 sparkline ------------------- */

export function KpiSparkChart({
  label,
  points,
  format,
}: {
  label: string;
  points: SparkPoint[];
  format: (value: number) => string;
}) {
  const config: ChartConfig = { value: { label, color: "var(--chart-2)" } };

  return (
    <ChartContainer config={config} className="aspect-auto h-[52px] w-full">
      <AreaChart data={points} margin={{ left: 0, right: 0, top: 4, bottom: 0 }}>
        <YAxis hide domain={["dataMin", "dataMax"]} />
        <XAxis dataKey="date" hide />
        <Area
          dataKey="value"
          stroke="var(--chart-2)"
          strokeWidth={1.5}
          fill="var(--chart-2)"
          fillOpacity={0.08}
          dot={false}
          isAnimationActive={false}
        />
        <ChartTooltip
          content={
            <ChartTooltipContent
              labelFormatter={(l) => mmdd(String(l))}
              formatter={(value) => (typeof value === "number" ? format(value) : "—")}
            />
          }
          cursor={{ stroke: "var(--border)" }}
        />
      </AreaChart>
    </ChartContainer>
  );
}

/* ------------------------ 每轮步数分布 ------------------------ */

export function StepDistributionChart({ bins }: { bins: EvaluationStepBin[] }) {
  const { t } = useTranslation("evaluation");
  const config: ChartConfig = { turns: { label: t("trajectory.turns"), color: "var(--chart-2)" } };

  return (
    <ChartContainer config={config} className="aspect-auto h-[170px] w-full sm:h-[190px]">
      <BarChart data={bins} margin={{ left: 0, right: 4, top: 8, bottom: 0 }}>
        <CartesianGrid vertical={false} />
        <XAxis dataKey="label" tickLine={false} axisLine={false} tickMargin={6} />
        <YAxis hide domain={[0, "dataMax"]} />
        <Bar dataKey="turns" fill="var(--chart-2)" radius={[3, 3, 0, 0]} isAnimationActive={false} />
        <ChartTooltip content={<ChartTooltipContent />} cursor={{ fill: "var(--muted)" }} />
      </BarChart>
    </ChartContainer>
  );
}

/* ------------------ 单任务：里程碑阶梯 + 累计成本 ------------------ */

export function MilestoneCostChart({ run }: { run: LongHorizonRun }) {
  const { t } = useTranslation("evaluation");
  const data = buildMilestoneProgress(run);

  const config: ChartConfig = {
    achieved: { label: t("run.milestonesAchieved"), color: "var(--chart-2)" },
    cost: { label: t("run.cumulativeCost"), color: "var(--muted-foreground)" },
  };

  return (
    <ChartContainer config={config} className="aspect-auto h-[220px] w-full sm:h-[260px]">
      <ComposedChart data={data} margin={{ left: 4, right: 8, top: 12, bottom: 0 }}>
        <CartesianGrid vertical={false} />
        <XAxis
          dataKey="turn"
          tickLine={false}
          axisLine={false}
          tickMargin={8}
          tickFormatter={(v: number) => String(v)}
        />
        <YAxis
          yAxisId="ms"
          domain={[0, run.milestones.length]}
          allowDecimals={false}
          tickLine={false}
          axisLine={false}
          width={30}
        />
        <YAxis
          yAxisId="cost"
          orientation="right"
          domain={[0, Math.ceil(run.totalCost)]}
          tickLine={false}
          axisLine={false}
          width={44}
          tickFormatter={(v: number) => `$${v}`}
        />
        <Line
          yAxisId="cost"
          dataKey="cost"
          stroke="var(--muted-foreground)"
          strokeWidth={2}
          strokeDasharray="5 4"
          dot={false}
          isAnimationActive={false}
        />
        <Line
          yAxisId="ms"
          type="stepAfter"
          dataKey="achieved"
          stroke="var(--chart-2)"
          strokeWidth={2.5}
          dot={{ r: 3 }}
          isAnimationActive={false}
        />
        <ChartTooltip
          content={<ChartTooltipContent labelFormatter={(l) => t("run.turnLabel", { index: l })} />}
          cursor={{ stroke: "var(--border)" }}
        />
      </ComposedChart>
    </ChartContainer>
  );
}
