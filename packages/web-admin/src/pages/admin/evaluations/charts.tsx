import { useTranslation } from "react-i18next";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Line,
  PolarAngleAxis,
  PolarGrid,
  PolarRadiusAxis,
  Radar,
  RadarChart,
  ReferenceArea,
  ReferenceLine,
  XAxis,
  YAxis,
} from "recharts";

import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@aibuddy/app/components/ui/chart";

import {
  buildMilestoneProgress,
  MOCK_JUDGE,
  MOCK_RELEASES,
  MOCK_STEP_BINS,
  OPTIMAL_STEPS,
  RECOMMENDED_VERSION,
  SUCCESS_TARGET,
  type DailyPoint,
  type KpiSpark,
  type LongHorizonRun,
  type VersionPoint,
} from "./data";

const mmdd = (iso: string): string => iso.slice(5).replace("-", "/");

/* ------------------- 单个核心指标的按天 sparkline ------------------- */

export function KpiSparkChart({ spark }: { spark: KpiSpark }) {
  const { t } = useTranslation("evaluation");
  const config: ChartConfig = { value: { label: t(`kpi.${spark.id}`), color: "var(--chart-2)" } };

  return (
    <ChartContainer config={config} className="aspect-auto h-[52px] w-full">
      <AreaChart data={spark.points} margin={{ left: 0, right: 0, top: 4, bottom: 0 }}>
        <YAxis hide domain={spark.domain} />
        <XAxis dataKey="date" hide />
        <Area
          dataKey="value"
          stroke="var(--chart-2)"
          strokeWidth={1.5}
          fill="var(--chart-2)"
          fillOpacity={0.08}
          isAnimationActive={false}
        />
        <ChartTooltip
          content={<ChartTooltipContent labelFormatter={(l) => mmdd(String(l))} />}
          cursor={{ stroke: "var(--border)" }}
        />
      </AreaChart>
    </ChartContainer>
  );
}

/* ------------------------- 每日线上成功率（按天） ------------------------- */

export function DailyTrendChart({ points }: { points: DailyPoint[] }) {
  const { t } = useTranslation("evaluation");

  const config: ChartConfig = {
    rate: { label: t("trend.daily"), color: "var(--foreground)" },
    rolling: { label: t("trend.rolling"), color: "var(--chart-2)" },
  };

  const pendingFrom = points.find((p) => p.pending)?.date;
  const last = points[points.length - 1]?.date;

  return (
    <ChartContainer config={config} className="aspect-auto h-[220px] w-full sm:h-[280px]">
      <ComposedChart data={points} margin={{ left: 4, right: 12, top: 8, bottom: 0 }}>
        <CartesianGrid vertical={false} />
        <XAxis dataKey="date" tickLine={false} axisLine={false} tickMargin={8} minTickGap={28} tickFormatter={mmdd} />
        <YAxis
          domain={[55, 95]}
          tickLine={false}
          axisLine={false}
          tickMargin={6}
          width={38}
          tickFormatter={(v: number) => `${v}%`}
        />
        {pendingFrom && last && (
          <ReferenceArea x1={pendingFrom} x2={last} fill="var(--muted-foreground)" fillOpacity={0.08} />
        )}
        <ReferenceLine
          y={SUCCESS_TARGET}
          stroke="var(--muted-foreground)"
          strokeDasharray="5 4"
          label={{ value: t("trend.target", { value: SUCCESS_TARGET }), position: "insideTopRight", fontSize: 11 }}
        />
        {MOCK_RELEASES.filter((r) => points.some((p) => p.date === r.date)).map((r) => (
          <ReferenceLine
            key={r.date}
            x={r.date}
            stroke="var(--chart-2)"
            strokeOpacity={0.6}
            label={{ value: r.label, position: "insideTop", fontSize: 11, fill: "var(--chart-2)" }}
          />
        ))}
        <Area dataKey="ciHigh" stroke="none" fill="var(--foreground)" fillOpacity={0.06} isAnimationActive={false} />
        <Area dataKey="ciLow" stroke="none" fill="var(--card)" fillOpacity={1} isAnimationActive={false} />
        <Line dataKey="rate" stroke="var(--foreground)" strokeWidth={2} dot={false} isAnimationActive={false} />
        <Line dataKey="rolling" stroke="var(--chart-2)" strokeWidth={2} dot={false} isAnimationActive={false} />
        <ChartTooltip
          content={<ChartTooltipContent labelFormatter={(l) => mmdd(String(l))} />}
          cursor={{ stroke: "var(--border)" }}
        />
      </ComposedChart>
    </ChartContainer>
  );
}

/* ----------------------- 版本演进：质量 vs 成本 ----------------------- */

export function VersionEvolutionChart({ points }: { points: VersionPoint[] }) {
  const { t } = useTranslation("evaluation");
  const kneeIndex = points.findIndex((p) => p.version === RECOMMENDED_VERSION);

  const config: ChartConfig = {
    rate: { label: t("versions.rate"), color: "var(--chart-2)" },
    cost: { label: t("versions.cost"), color: "var(--muted-foreground)" },
  };

  return (
    <ChartContainer config={config} className="aspect-auto h-[220px] w-full sm:h-[260px]">
      <ComposedChart data={points} margin={{ left: 4, right: 8, top: 20, bottom: 0 }}>
        <CartesianGrid vertical={false} />
        {kneeIndex >= 0 && (
          <ReferenceArea
            x1={points[kneeIndex].version}
            x2={points[points.length - 1].version}
            fill="var(--warning)"
            fillOpacity={0.07}
            label={{ value: t("versions.kneeHint"), position: "insideTop", fontSize: 11 }}
          />
        )}
        <XAxis dataKey="version" tickLine={false} axisLine={false} tickMargin={8} />
        <YAxis
          yAxisId="rate"
          domain={[55, 95]}
          tickLine={false}
          axisLine={false}
          width={38}
          tickFormatter={(v: number) => `${v}%`}
        />
        <YAxis
          yAxisId="cost"
          orientation="right"
          domain={[0, 1]}
          tickLine={false}
          axisLine={false}
          width={44}
          tickFormatter={(v: number) => `$${v.toFixed(1)}`}
        />
        <Line
          yAxisId="cost"
          dataKey="cost"
          stroke="var(--muted-foreground)"
          strokeWidth={2}
          strokeDasharray="5 4"
          dot={{ r: 3 }}
          isAnimationActive={false}
        />
        <Line
          yAxisId="rate"
          dataKey="rate"
          stroke="var(--chart-2)"
          strokeWidth={2.5}
          dot={{ r: 4 }}
          isAnimationActive={false}
        />
        <ChartTooltip content={<ChartTooltipContent />} cursor={{ stroke: "var(--border)" }} />
      </ComposedChart>
    </ChartContainer>
  );
}

/* ------------------ 人类偏好 / LLM-as-judge 雷达图 ------------------ */

export function JudgeRadarChart() {
  const { t } = useTranslation("evaluation");
  const data = MOCK_JUDGE.map((d) => ({
    dimension: t(`judge.dimension.${d.id}`),
    current: d.current,
    baseline: d.baseline,
  }));

  const config: ChartConfig = {
    current: { label: t("judge.current"), color: "var(--chart-2)" },
    baseline: { label: t("judge.baseline"), color: "var(--muted-foreground)" },
  };

  return (
    <ChartContainer config={config} className="aspect-auto h-full min-h-[210px] w-full">
      <RadarChart data={data} outerRadius="78%">
        <PolarGrid />
        <PolarAngleAxis dataKey="dimension" tick={{ fontSize: 11 }} />
        <PolarRadiusAxis domain={[0, 5]} tick={false} axisLine={false} />
        <Radar
          dataKey="baseline"
          stroke="var(--muted-foreground)"
          strokeDasharray="4 3"
          fill="var(--muted-foreground)"
          fillOpacity={0.1}
          isAnimationActive={false}
        />
        <Radar
          dataKey="current"
          stroke="var(--chart-2)"
          strokeWidth={2}
          fill="var(--chart-2)"
          fillOpacity={0.14}
          isAnimationActive={false}
        />
        <ChartTooltip content={<ChartTooltipContent />} />
      </RadarChart>
    </ChartContainer>
  );
}

/* ------------------ 轨迹步数分布（含参考最优步数） ------------------ */

export function StepDistributionChart() {
  const { t } = useTranslation("evaluation");
  const config: ChartConfig = { share: { label: t("trajectory.share"), color: "var(--chart-2)" } };

  return (
    <ChartContainer config={config} className="aspect-auto h-[170px] w-full sm:h-[190px]">
      <BarChart data={MOCK_STEP_BINS} margin={{ left: 0, right: 4, top: 8, bottom: 0 }}>
        <CartesianGrid vertical={false} />
        <XAxis dataKey="label" tickLine={false} axisLine={false} tickMargin={6} />
        <YAxis hide domain={[0, "dataMax"]} />
        <ReferenceLine
          x={String(OPTIMAL_STEPS)}
          stroke="var(--foreground)"
          strokeDasharray="4 3"
          label={{ value: t("trajectory.optimal", { steps: OPTIMAL_STEPS }), position: "insideTopRight", fontSize: 10 }}
        />
        <Bar dataKey="share" radius={[3, 3, 0, 0]} isAnimationActive={false}>
          {MOCK_STEP_BINS.map((bin) => (
            <Cell key={bin.label} fill={bin.withinOptimal ? "var(--chart-2)" : "var(--muted-foreground)"} />
          ))}
        </Bar>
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
