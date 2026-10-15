import type { ReactNode } from "react";
import { Loader2, RefreshCw, TrendingDown, TrendingUp } from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";

import type {
  ConfigVersionBreakdown,
  EvaluationDailyPoint,
  EvaluationJudgeStats,
  EvaluationKpis,
  EvaluationOverview,
  EvaluationSignal,
} from "@aibuddy/common";
import { Badge } from "@aibuddy/app/components/ui/badge";
import { Button } from "@aibuddy/app/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@aibuddy/app/components/ui/card";
import { cn } from "@aibuddy/app/lib/utils";
import { useAdminJudgeBatch } from "@aibuddy/web-admin/hooks/use-admin";
import { useAdminAction } from "@aibuddy/web-admin/hooks/use-admin-action";

import { KpiSparkChart, StepDistributionChart } from "./charts";
import { formatCount, formatDuration, formatPct, formatUsd, orDash, signOf, wilsonInterval } from "./format";

type KpiId = Exclude<
  keyof EvaluationKpis,
  "settled" | "feedbackCoverage" | "ratedReplies" | "judgeSuccessRate" | "judgeCoverage"
>;
type SparkKpiId = (typeof SPARK_IDS)[number];

/** Below this many samples a window's rate is mostly noise — its delta is hidden, not coloured. */
const MIN_SAMPLE = 30;
/** Below this many settled tasks a day's rate is left as a gap in the sparkline. */
const MIN_DAILY_SAMPLE = 3;

interface KpiSpec {
  id: KpiId;
  format: (v: number) => string;
  formatDelta: (d: number) => string;
  /** Which direction is good; null = neutral (volume). */
  better: "up" | "down" | null;
  /** Sample size the value rests on — gates the delta and feeds the note. */
  sample: (k: EvaluationKpis) => number;
  /** Rate KPIs whose value is a share of `sample` — shown with a 95% interval. */
  proportion?: boolean;
  /** Drill-down opened by clicking the tile. */
  signal?: EvaluationSignal;
  /** Maps to a daily series key for 7-day micro-trend; omit when no daily series exists. */
  trendId?: SparkKpiId;
}

const formatPointDelta = (d: number) => `${signOf(d)}${Math.abs(d).toFixed(1)}pt`;

const KPI_SPECS: KpiSpec[] = [
  {
    id: "tasks",
    format: formatCount,
    formatDelta: (d) => `${signOf(d)}${Math.abs(d)}`,
    better: null,
    sample: (k) => k.tasks,
  },
  {
    id: "successRate",
    format: formatPct,
    formatDelta: formatPointDelta,
    better: "up",
    sample: (k) => k.settled,
    proportion: true,
    signal: "unsuccessful",
    trendId: "successRate",
  },
  {
    id: "interventionRate",
    format: formatPct,
    formatDelta: formatPointDelta,
    better: "down",
    sample: (k) => k.settled,
    proportion: true,
    signal: "intervened",
    trendId: "interventionRate",
  },
  {
    id: "negativeFeedbackRate",
    format: formatPct,
    formatDelta: formatPointDelta,
    better: "down",
    sample: (k) => k.ratedReplies,
    signal: "negativeFeedback",
  },
  {
    id: "costPerTask",
    format: formatUsd,
    formatDelta: (d) => `${signOf(d)}${formatUsd(Math.abs(d))}`,
    better: "down",
    sample: (k) => k.tasks,
    signal: "costly",
    trendId: "costPerTask",
  },
  {
    id: "turnP95Ms",
    format: formatDuration,
    formatDelta: (d) => `${signOf(d)}${formatDuration(Math.abs(d))}`,
    better: "down",
    sample: (k) => k.tasks,
    signal: "slow",
    trendId: "turnP95Ms",
  },
];

/** Metrics drawn as daily sparklines — each must exist on both the KPI and the daily point. */
const SPARK_IDS = ["successRate", "interventionRate", "costPerTask", "turnP95Ms"] as const satisfies ReadonlyArray<
  KpiId & keyof EvaluationDailyPoint
>;

const INTERVENTION_REASONS = ["clarify", "approval", "userAbort", "negativeFeedback"] as const;

const REASON_SHADE = [
  "bg-muted-foreground",
  "bg-muted-foreground/70",
  "bg-muted-foreground/45",
  "bg-muted-foreground/25",
] as const;

/** Metrics the page intends to show but whose data is not collected yet, with the phase that brings it. */
const PENDING_METRICS = [
  { id: "toolAccuracy", phase: "P1" },
  { id: "stageLatency", phase: "P1" },
  { id: "backtrack", phase: "P2" },
  { id: "consistency", phase: "P3" },
  { id: "safety", phase: "P3" },
] as const;

/**
 * Direction of the last-N-days trend for a daily KPI series.
 * Splits the non-pending days in half and compares averages; returns null when there
 * are too few data points to say anything meaningful (< 4 days with valid values).
 */
function computeTrend(daily: EvaluationDailyPoint[], id: SparkKpiId): "up" | "down" | "flat" | null {
  const vals = daily
    .filter((p) => !p.pending)
    .map((p) => p[id])
    .filter((v): v is number => v != null);
  if (vals.length < 4) return null;
  const mid = Math.floor(vals.length / 2);
  const first = vals.slice(0, mid).reduce((a, b) => a + b, 0) / mid;
  const second = vals.slice(mid).reduce((a, b) => a + b, 0) / (vals.length - mid);
  const diff = second - first;
  if (Math.abs(diff) < 2) return "flat";
  return diff > 0 ? "up" : "down";
}

export function OverviewView({
  overview,
  onDrill,
  onDrillVersion,
}: {
  overview: EvaluationOverview;
  /** Open the drill-down list of tasks behind a metric. */
  onDrill: (signal: EvaluationSignal) => void;
  /** Open the drill-down list for a config version. */
  onDrillVersion: (v: ConfigVersionBreakdown) => void;
}) {
  const { t } = useTranslation("evaluation");
  const { current, previous, daily, interventions, trajectory, tools, latency, judgeStats } = overview;
  // Today is still running; days with too few settled tasks would draw 0% / 100% spikes.
  const sparkDaily = daily
    .filter((p) => !p.pending)
    .map((p) => (p.settled >= MIN_DAILY_SAMPLE ? p : { ...p, successRate: null, interventionRate: null }));

  const kpiNote = (spec: KpiSpec): string => {
    const n = spec.sample(current);
    if (spec.id === "tasks") return t("kpi.note.settled", { count: current.settled });
    if (spec.id === "negativeFeedbackRate")
      return t("kpi.note.coverage", { n, value: orDash(current.feedbackCoverage, formatPct) });
    const value = current[spec.id];
    if (spec.proportion && value != null) {
      const ci = wilsonInterval(Math.round((value / 100) * n), n);
      if (ci) return t("kpi.note.interval", { n, low: ci[0].toFixed(0), high: ci[1].toFixed(0) });
    }
    return t("kpi.note.sample", { n });
  };

  const reasonTotal = INTERVENTION_REASONS.reduce((a, id) => a + interventions.reasons[id], 0);
  const maxToolCalls = Math.max(1, ...tools.map((r) => r.calls));
  const maxLatency = Math.max(1, latency.turnP95Ms ?? 0, latency.stepP95Ms ?? 0);
  const maxSourceCost = Math.max(0.000001, ...overview.costBySource.map((c) => c.cost));

  const hasQualitySection = Boolean(judgeStats) || overview.configVersions.length > 0;

  return (
    <div className="flex flex-col">
      {/* KPI strip */}
      <div className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border sm:grid-cols-3 xl:grid-cols-6">
        {KPI_SPECS.map((spec) => {
          const value = current[spec.id];
          const prev = previous[spec.id];
          const smallSample = Math.min(spec.sample(current), spec.sample(previous)) < MIN_SAMPLE;
          const delta = value != null && prev != null && !smallSample ? value - prev : null;
          const tone =
            delta == null || delta === 0 || spec.better == null
              ? "text-muted-foreground"
              : delta > 0 === (spec.better === "up")
                ? "text-success"
                : "text-destructive";
          const deltaText =
            delta != null
              ? spec.formatDelta(delta)
              : value != null && prev != null
                ? t("kpi.smallSample")
                : t("kpi.noBaseline");

          const trend = spec.trendId ? computeTrend(sparkDaily, spec.trendId) : null;
          const trendTone =
            trend == null || trend === "flat"
              ? null
              : (trend === "up") === (spec.better === "up")
                ? "text-success"
                : "text-destructive";

          const body = (
            <>
              <span className="text-muted-foreground flex items-center gap-1 text-xs">
                {t(`kpi.${spec.id}`)}
                {trend === "up" && trendTone && <TrendingUp className={cn("size-3 shrink-0", trendTone)} />}
                {trend === "down" && trendTone && <TrendingDown className={cn("size-3 shrink-0", trendTone)} />}
              </span>
              <span className="text-2xl font-semibold tabular-nums">{orDash(value, spec.format)}</span>
              <span className="mt-auto flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className={cn("text-xs tabular-nums", tone)}>{deltaText}</span>
                <span className="text-muted-foreground text-xs tabular-nums">{kpiNote(spec)}</span>
              </span>
            </>
          );
          const tileClass = "bg-card outline-border flex flex-col gap-2 p-4 text-left outline";
          const { signal } = spec;
          return signal ? (
            <button
              key={spec.id}
              type="button"
              onClick={() => onDrill(signal)}
              title={t("drill.open")}
              className={cn(tileClass, "hover:bg-accent/50 cursor-pointer transition-colors")}
            >
              {body}
            </button>
          ) : (
            <div key={spec.id} className={tileClass}>
              {body}
            </div>
          );
        })}
      </div>

      {/* ------------------------------ 质量信号 ------------------------------ */}
      {hasQualitySection && (
        <>
          <SectionTitle>{t("section.quality")}</SectionTitle>
          <div
            className={cn(
              "grid gap-5",
              judgeStats && overview.configVersions.length > 0 ? "lg:grid-cols-[1fr_1.8fr]" : "grid-cols-1",
            )}
          >
            {judgeStats && <JudgeStatsCard stats={judgeStats} kpis={current} />}
            {overview.configVersions.length > 0 && (
              <ConfigVersionsCard versions={overview.configVersions} onDrillVersion={onDrillVersion} />
            )}
          </div>
        </>
      )}

      {/* ------------------------------ 结果质量 ------------------------------ */}
      <SectionTitle>{t("section.outcome")}</SectionTitle>

      <div className="grid gap-5 lg:grid-cols-[1.4fr_1fr]">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{t("dailyKpis.title")}</CardTitle>
            <CardDescription>{t("dailyKpis.subtitle", { days: overview.days })}</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-2 gap-4">
              {SPARK_IDS.map((id) => {
                const spec = KPI_SPECS.find((s) => s.id === id);
                if (!spec) return null;
                return (
                  <div key={id} className="flex flex-col gap-1 rounded-lg border p-3">
                    <span className="text-muted-foreground text-xs">{t(`kpi.${id}`)}</span>
                    <span className="text-xl font-semibold tabular-nums">{orDash(current[id], spec.format)}</span>
                    <KpiSparkChart
                      label={t(`kpi.${id}`)}
                      points={sparkDaily.map((p) => ({ date: p.date, value: p[id] }))}
                      format={spec.format}
                    />
                  </div>
                );
              })}
            </div>
            <p className="text-muted-foreground mt-3 border-t pt-3 text-xs leading-relaxed">{t("dailyKpis.note")}</p>
          </CardContent>
        </Card>

        {/* 工具调用分布 */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{t("tools.title")}</CardTitle>
            <CardDescription>{t("tools.subtitle", { calls: formatCount(overview.totalToolCalls) })}</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            {tools.length === 0 && <EmptyHint />}
            {tools.map((row) => (
              <div
                key={row.name}
                className="grid grid-cols-[92px_1fr_76px] items-center gap-3 sm:grid-cols-[132px_1fr_84px]"
              >
                <code className="truncate text-xs">{row.name}</code>
                <div className="bg-muted h-3 overflow-hidden rounded">
                  <div className="bg-chart-2 h-full" style={{ width: `${(row.calls / maxToolCalls) * 100}%` }} />
                </div>
                <span className="text-muted-foreground text-right text-xs tabular-nums">
                  {formatCount(row.calls)} · {formatPct((row.calls / Math.max(1, overview.totalToolCalls)) * 100)}
                </span>
              </div>
            ))}
            <p className="text-muted-foreground border-t pt-3 text-xs leading-relaxed">{t("tools.note")}</p>
          </CardContent>
        </Card>
      </div>

      {/* ------------------------------ 过程质量 ------------------------------ */}
      <SectionTitle>{t("section.process")}</SectionTitle>

      <div className="grid gap-5 lg:grid-cols-[1.4fr_1fr]">
        {/* 每轮步数分布 */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{t("trajectory.title")}</CardTitle>
            <CardDescription>{t("trajectory.subtitle", { turns: formatCount(trajectory.turns) })}</CardDescription>
          </CardHeader>
          <CardContent>
            <StepDistributionChart bins={trajectory.bins} />
            <div className="mt-4 flex flex-wrap gap-6 border-t pt-4">
              <Stat value={orDash(trajectory.avgSteps, (v) => v.toFixed(1))} label={t("trajectory.avgSteps")} />
              <Stat value={orDash(trajectory.avgToolCalls, (v) => v.toFixed(1))} label={t("trajectory.avgToolCalls")} />
              <Stat
                value={orDash(trajectory.abnormalFinishRate, formatPct)}
                label={t("trajectory.abnormalFinish")}
                onClick={trajectory.abnormalFinishRate ? () => onDrill("abnormalFinish") : undefined}
              />
              <Stat
                value={orDash(trajectory.loopRate, formatPct)}
                label={t("trajectory.loopRate")}
                onClick={trajectory.loopedTasks > 0 ? () => onDrill("loop") : undefined}
              />
            </div>
          </CardContent>
        </Card>

        {/* 人工介入 */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{t("intervention.title")}</CardTitle>
            <CardDescription>{t("intervention.subtitle")}</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <div className="flex items-baseline gap-2">
              <span className="text-3xl font-semibold tabular-nums">{orDash(current.interventionRate, formatPct)}</span>
              <span className="text-muted-foreground text-xs tabular-nums">
                {t("intervention.count", { intervened: interventions.intervened, settled: interventions.settled })}
              </span>
            </div>
            {reasonTotal > 0 && (
              <div className="flex h-3 overflow-hidden rounded-full">
                {INTERVENTION_REASONS.map((id, i) => (
                  <div
                    key={id}
                    className={REASON_SHADE[i]}
                    style={{ width: `${(interventions.reasons[id] / reasonTotal) * 100}%` }}
                  />
                ))}
              </div>
            )}
            <div className="flex flex-col gap-0.5">
              {INTERVENTION_REASONS.map((id, i) => (
                <button
                  key={id}
                  type="button"
                  disabled={interventions.reasons[id] === 0}
                  onClick={() => onDrill(id)}
                  className="hover:bg-accent/50 -mx-2 flex items-center gap-2.5 rounded-md px-2 py-1 text-left text-xs transition-colors disabled:pointer-events-none"
                >
                  <span className={cn("size-2 shrink-0 rounded-[2px]", REASON_SHADE[i])} />
                  <span className="truncate">{t(`intervention.reason.${id}`)}</span>
                  <span className="text-muted-foreground ml-auto tabular-nums">{interventions.reasons[id]}</span>
                </button>
              ))}
            </div>
            <p className="text-muted-foreground border-t pt-3 text-xs leading-relaxed">{t("intervention.note")}</p>
          </CardContent>
        </Card>
      </div>

      {/* --------------------------- 成本与延迟 --------------------------- */}
      <SectionTitle>{t("section.cost")}</SectionTitle>

      <div className="grid gap-5 lg:grid-cols-3">
        {/* 延迟 */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{t("latency.title")}</CardTitle>
            <CardDescription>{t("latency.subtitle")}</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            {(
              [
                { id: "turn", p50: latency.turnP50Ms, p95: latency.turnP95Ms },
                { id: "step", p50: latency.stepP50Ms, p95: latency.stepP95Ms },
              ] as const
            ).map((row) => (
              <div key={row.id} className="flex flex-col gap-2">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-xs">{t(`latency.stage.${row.id}`)}</span>
                  <span className="text-muted-foreground text-xs tabular-nums">
                    P50 {orDash(row.p50, formatDuration)} · P95 {orDash(row.p95, formatDuration)}
                  </span>
                </div>
                <div className="bg-muted relative h-4 overflow-hidden rounded">
                  <div
                    className="bg-muted-foreground/40 absolute inset-y-0 left-0"
                    style={{ width: `${((row.p95 ?? 0) / maxLatency) * 100}%` }}
                  />
                  <div
                    className="bg-chart-2 absolute inset-y-0 left-0"
                    style={{ width: `${((row.p50 ?? 0) / maxLatency) * 100}%` }}
                  />
                </div>
              </div>
            ))}
            <div className="text-muted-foreground flex gap-4 text-xs">
              <Legend className="bg-chart-2" label="P50" />
              <Legend className="bg-muted-foreground/40" label="P95" />
            </div>
            <p className="text-muted-foreground border-t pt-3 text-xs leading-relaxed">{t("latency.note")}</p>
          </CardContent>
        </Card>

        {/* 成本构成 by source */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{t("cost.title")}</CardTitle>
            <CardDescription>{t("cost.subtitle")}</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            {overview.costBySource.length === 0 && <EmptyHint />}
            {overview.costBySource.map((slice) => (
              <div key={slice.source} className="grid grid-cols-[112px_1fr_64px] items-center gap-3">
                <span className="truncate text-xs">
                  {t(`cost.source.${slice.source}`, { defaultValue: slice.source })}
                </span>
                <div className="bg-muted h-3 overflow-hidden rounded">
                  <div className="bg-chart-2 h-full" style={{ width: `${(slice.cost / maxSourceCost) * 100}%` }} />
                </div>
                <span className="text-right text-xs tabular-nums">{formatUsd(slice.cost)}</span>
              </div>
            ))}
            <p className="text-muted-foreground border-t pt-3 text-xs leading-relaxed">
              {t("cost.note")}
              {overview.unpricedModels.length > 0 &&
                ` ${t("cost.unpriced", { models: overview.unpricedModels.join(", ") })}`}
            </p>
          </CardContent>
        </Card>

        {/* 成本构成 by model */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{t("costByModel.title")}</CardTitle>
            <CardDescription>{t("costByModel.subtitle")}</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            {overview.costByModel.length === 0 && <EmptyHint />}
            {overview.costByModel.map((slice) => (
              <div key={slice.modelId} className="grid grid-cols-[1fr_auto] items-center gap-3">
                <div className="flex min-w-0 flex-col gap-1">
                  <code className="truncate text-xs" title={slice.modelId}>
                    {slice.modelId}
                  </code>
                  <div className="bg-muted h-2 overflow-hidden rounded">
                    <div
                      className="bg-chart-3 h-full"
                      style={{
                        width: `${(slice.cost / Math.max(0.000001, overview.costByModel[0]?.cost ?? 0)) * 100}%`,
                      }}
                    />
                  </div>
                </div>
                <span className="shrink-0 text-xs tabular-nums">{formatUsd(slice.cost)}</span>
              </div>
            ))}
            <p className="text-muted-foreground border-t pt-3 text-xs leading-relaxed">{t("costByModel.note")}</p>
          </CardContent>
        </Card>
      </div>

      {/* --------------------------- 待接入指标 --------------------------- */}
      <SectionTitle>{t("section.pending")}</SectionTitle>

      <Card>
        <CardContent className="grid gap-x-8 gap-y-4 pt-6 sm:grid-cols-2 xl:grid-cols-4">
          {PENDING_METRICS.map((m) => (
            <div key={m.id} className="flex flex-col gap-1.5">
              <span className="flex items-center gap-2 text-xs font-medium">
                {t(`pending.${m.id}.title`)}
                <Badge variant="outline" className="text-2xs font-normal">
                  {m.phase}
                </Badge>
              </span>
              <span className="text-muted-foreground text-xs leading-relaxed">{t(`pending.${m.id}.needs`)}</span>
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Judge stats card
// ─────────────────────────────────────────────────────────────────────────────

const VERDICT_COLOR = {
  passed: "bg-emerald-500",
  partial: "bg-amber-500",
  failed: "bg-rose-500",
} as const;

function JudgeStatsCard({ stats, kpis }: { stats: EvaluationJudgeStats; kpis: EvaluationKpis }) {
  const { t } = useTranslation("evaluation");
  const total = (stats.passedRate ?? 0) + (stats.partialRate ?? 0) + (stats.failedRate ?? 0);
  const COVERAGE_THRESHOLD = 20;
  const showJudgeRate = kpis.judgeCoverage != null && kpis.judgeCoverage >= COVERAGE_THRESHOLD;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{t("judge.title")}</CardTitle>
        <CardDescription>
          {t("judge.subtitle", { judged: stats.judged, coverage: orDash(stats.coverage, formatPct) })}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {showJudgeRate && (
          <div className="flex items-baseline gap-2.5">
            <span className="text-3xl font-semibold text-emerald-600 tabular-nums dark:text-emerald-400">
              {orDash(kpis.judgeSuccessRate, formatPct)}
            </span>
            <span className="text-muted-foreground text-sm">{t("judge.successRateLabel")}</span>
          </div>
        )}
        {total > 0 && (
          <div className="flex h-4 overflow-hidden rounded-full">
            {(["passed", "partial", "failed"] as const).map((v) => {
              const rate = stats[`${v}Rate`];
              if (!rate) return null;
              return (
                <div
                  key={v}
                  className={VERDICT_COLOR[v]}
                  style={{ width: `${rate}%` }}
                  title={`${t(`judge.verdict.${v}`)}: ${formatPct(rate)}`}
                />
              );
            })}
          </div>
        )}
        <div className="flex flex-wrap gap-6">
          {(["passed", "partial", "failed"] as const).map((v) => (
            <div key={v} className="flex items-center gap-2">
              <span className={cn("size-2.5 rounded-[2px]", VERDICT_COLOR[v])} />
              <span className="text-xs">{t(`judge.verdict.${v}`)}</span>
              <span className="text-muted-foreground text-xs tabular-nums">{orDash(stats[`${v}Rate`], formatPct)}</span>
            </div>
          ))}
        </div>
        <p className="text-muted-foreground border-t pt-3 text-xs leading-relaxed">{t("judge.note")}</p>
      </CardContent>
    </Card>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Config versions card
// ─────────────────────────────────────────────────────────────────────────────

function ConfigVersionsCard({
  versions,
  onDrillVersion,
}: {
  versions: ConfigVersionBreakdown[];
  onDrillVersion: (v: ConfigVersionBreakdown) => void;
}) {
  const { t } = useTranslation("evaluation");
  const canManage = useAdminAction("evaluations.run");
  const judgeBatch = useAdminJudgeBatch();
  const baselineIdx = versions.reduce((maxI, v, i, arr) => (v.tasks > arr[maxI].tasks ? i : maxI), 0);
  const baseline = versions[baselineIdx];

  const handleRejudge = () => {
    judgeBatch.mutate(undefined, {
      onSuccess: ({ queued }) => {
        toast.success(t("configVersions.rejudgeQueued", { count: queued }));
      },
      onError: () => {
        toast.error(t("configVersions.rejudgeFailed"));
      },
    });
  };

  return (
    <Card>
      <CardHeader>
        <div className="flex items-start justify-between gap-3">
          <div>
            <CardTitle className="text-base">{t("configVersions.title")}</CardTitle>
            <CardDescription>{t("configVersions.subtitle", { count: versions.length })}</CardDescription>
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={handleRejudge}
            disabled={!canManage || judgeBatch.isPending}
            className="shrink-0"
          >
            {judgeBatch.isPending ? <Loader2 className="size-3.5 animate-spin" /> : <RefreshCw className="size-3.5" />}
            {t("configVersions.rejudgeBtn")}
          </Button>
        </div>
      </CardHeader>
      <CardContent>
        <div className="flex flex-col divide-y">
          {versions.map((v, i) => {
            const isLatest = i === 0;
            const isBaseline = i === baselineIdx;
            const delta =
              v.successRate != null && baseline.successRate != null && !isBaseline
                ? v.successRate - baseline.successRate
                : null;

            return (
              <button
                key={`${v.hash}-${i}`}
                type="button"
                onClick={() => onDrillVersion(v)}
                className="hover:bg-accent/50 -mx-1 grid cursor-pointer grid-cols-[auto_1fr_auto] items-center gap-x-4 gap-y-1 rounded-md px-1 py-3 text-left transition-colors first:pt-0 last:pb-0"
              >
                {/* Left: version label + hash */}
                <div className="flex min-w-0 items-center gap-2.5">
                  <span
                    className={cn(
                      "size-2 shrink-0 rounded-full",
                      isLatest ? "bg-emerald-500" : "bg-muted-foreground/25",
                    )}
                  />
                  <span className="w-6 shrink-0 text-xs font-semibold tabular-nums">{v.label}</span>
                  <code className="text-muted-foreground hidden text-xs sm:block">{v.hash}</code>
                  <div className="flex shrink-0 items-center gap-1.5">
                    {isLatest && (
                      <Badge
                        variant="outline"
                        className="text-2xs border-emerald-500/40 text-emerald-600 dark:text-emerald-400"
                      >
                        {t("configVersions.current")}
                      </Badge>
                    )}
                    {isBaseline && !isLatest && (
                      <Badge variant="outline" className="text-muted-foreground text-2xs">
                        {t("configVersions.baseline")}
                      </Badge>
                    )}
                  </div>
                </div>

                {/* Middle: success rate bar */}
                <div className="flex min-w-0 items-center gap-2.5">
                  <div className="bg-muted h-2 min-w-0 flex-1 overflow-hidden rounded-full">
                    <div
                      className={cn(
                        "h-full rounded-full transition-all",
                        isBaseline
                          ? "bg-muted-foreground/50"
                          : delta == null
                            ? "bg-muted-foreground/30"
                            : delta > 0
                              ? "bg-emerald-500"
                              : delta < 0
                                ? "bg-rose-400"
                                : "bg-muted-foreground/50",
                      )}
                      style={{ width: `${v.successRate ?? 0}%` }}
                    />
                  </div>
                  <span className="w-10 shrink-0 text-right text-xs font-medium tabular-nums">
                    {orDash(v.successRate, formatPct)}
                  </span>
                </div>

                {/* Right: delta pill + judge + n */}
                <div className="flex shrink-0 items-center gap-3">
                  <span
                    className={cn(
                      "text-2xs min-w-[46px] rounded-md px-1.5 py-0.5 text-center font-medium tabular-nums",
                      isBaseline
                        ? "bg-muted text-muted-foreground"
                        : delta == null
                          ? "invisible"
                          : delta > 0
                            ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                            : delta < 0
                              ? "bg-rose-500/10 text-rose-500"
                              : "bg-muted text-muted-foreground",
                    )}
                  >
                    {isBaseline
                      ? t("configVersions.baseline")
                      : delta != null
                        ? `${signOf(delta)}${Math.abs(delta).toFixed(1)}pt`
                        : "—"}
                  </span>
                  <span className="text-muted-foreground hidden w-16 text-right text-xs tabular-nums lg:block">
                    {t("configVersions.judgeShort")}: {orDash(v.judgeSuccessRate, formatPct)}
                  </span>
                  <span className="text-muted-foreground hidden w-10 text-right text-xs tabular-nums md:block">
                    n={v.tasks}
                  </span>
                </div>
              </button>
            );
          })}
        </div>
        <p className="text-muted-foreground mt-3 border-t pt-3 text-xs leading-relaxed">{t("configVersions.note")}</p>
      </CardContent>
    </Card>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Shared primitives
// ─────────────────────────────────────────────────────────────────────────────

function SectionTitle({ children }: { children: ReactNode }) {
  return (
    <h2 className="text-muted-foreground mt-10 mb-4 text-xs font-semibold tracking-[0.08em] uppercase">{children}</h2>
  );
}

function Stat({ value, label, onClick }: { value: string; label: string; onClick?: () => void }) {
  const body = (
    <>
      <span className="text-lg font-semibold tabular-nums">{value}</span>
      <span className="text-muted-foreground text-xs">{label}</span>
    </>
  );
  return onClick ? (
    <button
      type="button"
      onClick={onClick}
      className="hover:bg-accent/50 -m-1.5 flex flex-col gap-1 rounded-md p-1.5 text-left transition-colors"
    >
      {body}
    </button>
  ) : (
    <div className="flex flex-col gap-1">{body}</div>
  );
}

function Legend({ className, label }: { className: string; label: string }) {
  return (
    <span className="flex items-center gap-1.5">
      <span className={cn("size-2.5 rounded-[2px]", className)} />
      {label}
    </span>
  );
}

function EmptyHint() {
  const { t } = useTranslation("evaluation");
  return <p className="text-muted-foreground py-6 text-center text-xs">{t("page.empty")}</p>;
}
