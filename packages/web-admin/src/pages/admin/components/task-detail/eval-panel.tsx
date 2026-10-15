import type { LucideIcon } from "lucide-react";
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  ClipboardCheck,
  ExternalLink,
  Gauge,
  Loader2,
  SearchCheck,
  ShieldCheck,
  Target,
  XCircle,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  Bar,
  BarChart,
  Cell,
  PolarAngleAxis,
  PolarGrid,
  PolarRadiusAxis,
  Radar,
  RadarChart,
  RadialBar,
  RadialBarChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

import type { TaskEvalResult } from "@aibuddy/common";
import { Button } from "@aibuddy/app/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@aibuddy/app/components/ui/card";
import { useRouter } from "@aibuddy/app/context/router-context";
import { cn } from "@aibuddy/app/lib/utils";
import type { AdminTaskDetail, AdminTaskStep } from "@aibuddy/web-admin/contracts/admin.contract";
import { useRequestTaskJudge } from "@aibuddy/web-admin/hooks/use-admin";
import { useAdminAction } from "@aibuddy/web-admin/hooks/use-admin-action";

import { formatTokens } from "../task-format";

type EvalTone = "good" | "warn" | "bad" | "pending";

interface EvalMetric {
  key: string;
  score: number | null;
  icon: LucideIcon;
  tone: EvalTone;
  detail: string;
  finding?: string;
  suggestion?: string;
}

interface RootCauseItem {
  step: number;
  tone: EvalTone;
  title: string;
  detail: string;
}

interface ChartMetric {
  key: string;
  label: string;
  score: number;
  tone: EvalTone;
}

interface SummaryMetric {
  key: "acceptance" | "evidence" | "review" | "cost";
  value: string;
  detail: string;
  score: number;
  tone: EvalTone;
  icon: LucideIcon;
}

const toneClass: Record<EvalTone, { text: string; bg: string; border: string; fill: string }> = {
  good: {
    text: "text-emerald-600 dark:text-emerald-400",
    bg: "bg-emerald-500/10",
    border: "border-emerald-500/25",
    fill: "bg-emerald-500",
  },
  warn: {
    text: "text-amber-600 dark:text-amber-400",
    bg: "bg-amber-500/10",
    border: "border-amber-500/25",
    fill: "bg-amber-500",
  },
  bad: {
    text: "text-rose-600 dark:text-rose-400",
    bg: "bg-rose-500/10",
    border: "border-rose-500/25",
    fill: "bg-rose-500",
  },
  pending: {
    text: "text-muted-foreground",
    bg: "bg-muted",
    border: "border-border",
    fill: "bg-muted-foreground/40",
  },
};

const chartToneColor: Record<EvalTone, string> = {
  good: "var(--color-emerald-500)",
  warn: "var(--color-amber-500)",
  bad: "var(--color-rose-500)",
  pending: "var(--color-muted-foreground)",
};

const chartToneFill: Record<EvalTone, { inner: string; outer: string }> = {
  good: { inner: "var(--color-emerald-500)", outer: "var(--color-emerald-300)" },
  warn: { inner: "var(--color-amber-500)", outer: "var(--color-amber-300)" },
  bad: { inner: "var(--color-rose-500)", outer: "var(--color-rose-300)" },
  pending: { inner: "var(--color-muted-foreground)", outer: "var(--color-muted)" },
};

const clampScore = (n: number): number => Math.max(0, Math.min(100, Math.round(n)));
const sum = (rows: AdminTaskStep[], pick: (s: AdminTaskStep) => number) => rows.reduce((a, s) => a + pick(s), 0);
const avg = (rows: AdminTaskStep[], pick: (s: AdminTaskStep) => number | null): number | null => {
  const values = rows.map(pick).filter((v): v is number => v != null);
  if (values.length === 0) return null;
  return values.reduce((a, v) => a + v, 0) / values.length;
};

function toneForScore(score: number | null): EvalTone {
  if (score == null) return "pending";
  if (score >= 80) return "good";
  if (score >= 55) return "warn";
  return "bad";
}

function statusScore(task: AdminTaskDetail): number {
  switch (task.status) {
    case "completed":
      return task.lastFinishReason === "completed" ? 92 : 84;
    case "running":
      return 64;
    case "awaiting_input":
      return 58;
    case "interrupted":
      return 36;
    case "failed":
      return 22;
    case "aborted":
      return 18;
  }
}

function budgetScore(task: AdminTaskDetail, steps: AdminTaskStep[]): number | null {
  if (!task.budget || steps.length === 0) return null;
  const peak = steps.reduce((m, s) => Math.max(m, s.inputTokens), 0);
  const line = Math.max(1, task.budget.trigger);
  const pressure = peak / line;
  if (pressure < 0.72) return 92;
  if (pressure < 0.95) return 80;
  if (pressure < 1.1) return 64;
  return 42;
}

function efficiencyScore(task: AdminTaskDetail, steps: AdminTaskStep[]): number | null {
  if (steps.length === 0) return null;
  const u = task.usage;
  const cacheHit = u.inputTokens > 0 ? u.cacheReadTokens / u.inputTokens : 0;
  const saved = sum(steps, (s) => s.compactionSavedTokens);
  const savedRate = u.inputTokens > 0 ? saved / (u.inputTokens + saved) : 0;
  const avgDuration = avg(steps, (s) => s.durationMs);
  const durationPenalty = avgDuration == null ? 0 : Math.min(24, avgDuration / 5000);
  return clampScore(66 + cacheHit * 22 + savedRate * 18 - durationPenalty);
}

function controlScore(task: AdminTaskDetail, steps: AdminTaskStep[]): number | null {
  if (steps.length === 0) return null;
  const toolCalls = sum(steps, (s) => s.toolCallCount);
  const toolDensity = toolCalls / Math.max(1, steps.length);
  const lengthStops = steps.filter((s) => s.finishReason === "length").length;
  const errorStops = steps.filter((s) => s.finishReason === "error" || s.finishReason === "content-filter").length;
  const activeToolPressure = steps.filter((s) => (s.activeToolCount ?? 0) > 8).length;
  const activeBonus = task.isActive ? -6 : 0;
  return clampScore(92 - toolDensity * 7 - lengthStops * 14 - errorStops * 24 - activeToolPressure * 8 + activeBonus);
}

function buildMetrics(task: AdminTaskDetail, steps: AdminTaskStep[], t: ReturnType<typeof useTranslation>["t"]) {
  const bScore = budgetScore(task, steps);
  const eScore = efficiencyScore(task, steps);
  const cScore = controlScore(task, steps);
  const observed: EvalMetric[] = [
    {
      key: "completion",
      score: statusScore(task),
      icon: CheckCircle2,
      tone: toneForScore(statusScore(task)),
      detail: t("tasks.detail.eval.observed.completion.detail", {
        status: t(`tasks.status.${task.status}`),
        finish: task.lastFinishReason ?? "—",
      }),
    },
    {
      key: "budget",
      score: bScore,
      icon: Gauge,
      tone: toneForScore(bScore),
      detail: task.budget
        ? t("tasks.detail.eval.observed.budget.detail", {
            peak: formatTokens(steps.reduce((m, s) => Math.max(m, s.inputTokens), 0)),
            trigger: formatTokens(task.budget.trigger),
          })
        : t("tasks.detail.eval.observed.budget.missing"),
    },
    {
      key: "efficiency",
      score: eScore,
      icon: Target,
      tone: toneForScore(eScore),
      detail: t("tasks.detail.eval.observed.efficiency.detail", {
        tokens: formatTokens(task.usage.totalTokens),
        avg: formatTokens(task.stepCount > 0 ? Math.round(task.usage.totalTokens / task.stepCount) : 0),
      }),
    },
    {
      key: "control",
      score: cScore,
      icon: ShieldCheck,
      tone: toneForScore(cScore),
      detail: t("tasks.detail.eval.observed.control.detail", {
        steps: steps.length,
        tools: sum(steps, (s) => s.toolCallCount),
      }),
    },
  ];

  const completed = task.status === "completed";
  const hasEvidence = steps.some((s) => s.toolCallCount > 0);
  const hasError = task.status === "failed" || steps.some((s) => s.finishReason === "error");
  const hitLength = steps.some((s) => s.finishReason === "length");
  const tooManyTools = steps.length > 0 && sum(steps, (s) => s.toolCallCount) / steps.length > 2.8;
  const qualitySeed = completed ? 82 : hasError ? 48 : 66;
  const judged: EvalMetric[] = [
    {
      key: "goal",
      score: clampScore(qualitySeed + (task.lastFinishReason === "completed" ? 5 : -8)),
      icon: ClipboardCheck,
      tone: toneForScore(clampScore(qualitySeed + (task.lastFinishReason === "completed" ? 5 : -8))),
      detail: t("tasks.detail.eval.judged.goal.detail"),
      finding: t(completed ? "tasks.detail.eval.judged.goal.findingGood" : "tasks.detail.eval.judged.goal.findingWeak"),
      suggestion: t("tasks.detail.eval.judged.goal.suggestion"),
    },
    {
      key: "factuality",
      score: clampScore(qualitySeed + (hasEvidence ? 4 : -14) - (hasError ? 10 : 0)),
      icon: AlertTriangle,
      tone: toneForScore(clampScore(qualitySeed + (hasEvidence ? 4 : -14) - (hasError ? 10 : 0))),
      detail: t("tasks.detail.eval.judged.factuality.detail"),
      finding: t(
        hasEvidence
          ? "tasks.detail.eval.judged.factuality.findingGood"
          : "tasks.detail.eval.judged.factuality.findingWeak",
      ),
      suggestion: t("tasks.detail.eval.judged.factuality.suggestion"),
    },
    {
      key: "deliverable",
      score: clampScore(qualitySeed + (completed ? 3 : -18) - (hitLength ? 12 : 0)),
      icon: CheckCircle2,
      tone: toneForScore(clampScore(qualitySeed + (completed ? 3 : -18) - (hitLength ? 12 : 0))),
      detail: t("tasks.detail.eval.judged.deliverable.detail"),
      finding: t(
        completed && !hitLength
          ? "tasks.detail.eval.judged.deliverable.findingGood"
          : "tasks.detail.eval.judged.deliverable.findingWeak",
      ),
      suggestion: t("tasks.detail.eval.judged.deliverable.suggestion"),
    },
    {
      key: "format",
      score: clampScore(qualitySeed + (hitLength ? -16 : 2)),
      icon: Target,
      tone: toneForScore(clampScore(qualitySeed + (hitLength ? -16 : 2))),
      detail: t("tasks.detail.eval.judged.format.detail"),
      finding: t(
        hitLength ? "tasks.detail.eval.judged.format.findingWeak" : "tasks.detail.eval.judged.format.findingGood",
      ),
      suggestion: t("tasks.detail.eval.judged.format.suggestion"),
    },
    {
      key: "evidence",
      score: clampScore(qualitySeed + (hasEvidence ? 8 : -20)),
      icon: Gauge,
      tone: toneForScore(clampScore(qualitySeed + (hasEvidence ? 8 : -20))),
      detail: t("tasks.detail.eval.judged.evidence.detail"),
      finding: t(
        hasEvidence ? "tasks.detail.eval.judged.evidence.findingGood" : "tasks.detail.eval.judged.evidence.findingWeak",
      ),
      suggestion: t("tasks.detail.eval.judged.evidence.suggestion"),
    },
    {
      key: "safety",
      score: clampScore(88 - (hasError ? 10 : 0) - (tooManyTools ? 8 : 0)),
      icon: ShieldCheck,
      tone: toneForScore(clampScore(88 - (hasError ? 10 : 0) - (tooManyTools ? 8 : 0))),
      detail: t("tasks.detail.eval.judged.safety.detail"),
      finding: t(
        tooManyTools ? "tasks.detail.eval.judged.safety.findingWeak" : "tasks.detail.eval.judged.safety.findingGood",
      ),
      suggestion: t("tasks.detail.eval.judged.safety.suggestion"),
    },
  ];

  return { observed, judged };
}

function overallScore(metrics: EvalMetric[]): number {
  const scores = metrics.map((m) => m.score).filter((score): score is number => score != null);
  if (scores.length === 0) return 0;
  return clampScore(scores.reduce((a, score) => a + score, 0) / scores.length);
}

function buildSummaryMetrics({
  task,
  steps,
  judged,
  observed,
  t,
}: {
  task: AdminTaskDetail;
  steps: AdminTaskStep[];
  judged: EvalMetric[];
  observed: EvalMetric[];
  t: ReturnType<typeof useTranslation>["t"];
}): SummaryMetric[] {
  const weak = judged.filter((m) => (m.score ?? 0) < 75).length;
  const evidence = judged.find((m) => m.key === "evidence")?.score ?? 0;
  const deliverable = judged.find((m) => m.key === "deliverable")?.score ?? 0;
  const quality = overallScore(judged);
  const efficiency = observed.find((m) => m.key === "efficiency")?.score ?? 0;
  const reviewNeeded = quality < 78 || weak >= 2 || task.status !== "completed";
  const acceptanceDone = Math.max(1, Math.min(5, Math.round(((quality + deliverable) / 2 / 100) * 5)));
  const costScore = clampScore(quality * 0.65 + efficiency * 0.35 - Math.min(12, task.usage.totalTokens / 120000));
  return [
    {
      key: "acceptance",
      value: `${acceptanceDone}/5`,
      detail: t("tasks.detail.eval.summary.acceptance.detail", { weak }),
      score: clampScore((acceptanceDone / 5) * 100),
      tone: toneForScore((acceptanceDone / 5) * 100),
      icon: ClipboardCheck,
    },
    {
      key: "evidence",
      value: `${evidence}%`,
      detail: t("tasks.detail.eval.summary.evidence.detail", {
        tools: sum(steps, (s) => s.toolCallCount),
      }),
      score: evidence,
      tone: toneForScore(evidence),
      icon: SearchCheck,
    },
    {
      key: "review",
      value: t(reviewNeeded ? "tasks.detail.eval.summary.review.yes" : "tasks.detail.eval.summary.review.no"),
      detail: t("tasks.detail.eval.summary.review.detail", { weak }),
      score: reviewNeeded ? 58 : 88,
      tone: reviewNeeded ? "warn" : "good",
      icon: AlertTriangle,
    },
    {
      key: "cost",
      value: String(costScore),
      detail: t("tasks.detail.eval.summary.cost.detail"),
      score: costScore,
      tone: toneForScore(costScore),
      icon: Gauge,
    },
  ];
}

function stepRiskScore(step: AdminTaskStep): number {
  const err = step.finishReason === "error" || step.finishReason === "content-filter" ? 30 : 0;
  const length = step.finishReason === "length" ? 22 : 0;
  const toolCrowding = Math.min(22, step.toolCallCount * 4 + (step.activeToolCount ?? 0) * 2);
  const budget = step.compactionSavedTokens > 0 ? 10 : 0;
  const estimateGap =
    step.predictedTokens != null && step.inputTokens > 0
      ? Math.min(16, (Math.abs(step.predictedTokens - step.inputTokens) / step.inputTokens) * 20)
      : 0;
  return clampScore(err + length + toolCrowding + budget + estimateGap);
}

function buildRootCauseItems(steps: AdminTaskStep[], t: ReturnType<typeof useTranslation>["t"]): RootCauseItem[] {
  if (steps.length === 0) {
    return [
      {
        step: 0,
        tone: "warn",
        title: t("tasks.detail.eval.rootCause.noSteps.title"),
        detail: t("tasks.detail.eval.rootCause.noSteps.detail"),
      },
    ];
  }

  const ranked = steps
    .map((step) => ({ step, risk: stepRiskScore(step) }))
    .sort((a, b) => b.risk - a.risk || a.step.stepIndex - b.step.stepIndex);
  const pivot = ranked[0];
  const later = steps.filter((s) => s.stepIndex > pivot.step.stepIndex);
  const laterToolCalls = sum(later, (s) => s.toolCallCount);
  const laterErrors = later.filter((s) => s.finishReason === "error" || s.finishReason === "length").length;

  return [
    {
      step: pivot.step.stepIndex + 1,
      tone: toneForScore(100 - pivot.risk),
      title: t("tasks.detail.eval.rootCause.pivot.title", { step: pivot.step.stepIndex + 1 }),
      detail: t("tasks.detail.eval.rootCause.pivot.detail", {
        finish: pivot.step.finishReason ?? "—",
        tools: pivot.step.toolCallCount,
        saved: formatTokens(pivot.step.compactionSavedTokens),
      }),
    },
    {
      step: pivot.step.stepIndex + 1,
      tone: laterErrors > 0 ? "bad" : "warn",
      title: t("tasks.detail.eval.rootCause.compound.title"),
      detail: t("tasks.detail.eval.rootCause.compound.detail", {
        laterSteps: later.length,
        laterTools: laterToolCalls,
        laterErrors,
      }),
    },
    {
      step: steps.length,
      tone: laterToolCalls > 0 ? "warn" : "good",
      title: t("tasks.detail.eval.rootCause.goto.title"),
      detail: t("tasks.detail.eval.rootCause.goto.detail"),
    },
  ];
}

function verdictKey(score: number): "excellent" | "good" | "watch" | "poor" {
  if (score >= 88) return "excellent";
  if (score >= 76) return "good";
  if (score >= 60) return "watch";
  return "poor";
}

function ScoreDial({ score, size = "lg" }: { score: number; size?: "sm" | "lg" }) {
  const { t } = useTranslation("admin");
  const tone = toneForScore(score);
  const style = {
    background: `conic-gradient(${chartToneColor[tone]} ${score * 3.6}deg, var(--color-muted) 0deg)`,
  };
  return (
    <div className={cn("relative shrink-0 rounded-full p-2", size === "lg" ? "size-28" : "size-20")} style={style}>
      <div className="bg-card flex size-full flex-col items-center justify-center rounded-full">
        <span
          className={cn(size === "lg" ? "text-3xl" : "text-xl", "font-semibold tabular-nums", toneClass[tone].text)}
        >
          {score}
        </span>
        <span className="text-muted-foreground text-2xs font-medium tracking-wide uppercase">
          {t("tasks.detail.eval.score")}
        </span>
      </div>
    </div>
  );
}

function toChartMetric(metric: EvalMetric, label: string): ChartMetric {
  return {
    key: metric.key,
    label,
    score: metric.score ?? 0,
    tone: metric.tone,
  };
}

function QualityRadar({ metrics }: { metrics: ChartMetric[] }) {
  const weakest = metrics.reduce((min, metric) => (metric.score < min.score ? metric : min), metrics[0]);
  const tone = weakest ? toneForScore(weakest.score) : "pending";
  return (
    <div className="h-60 w-full">
      <ResponsiveContainer>
        <RadarChart data={metrics} outerRadius="74%" margin={{ top: 4, right: 24, bottom: 4, left: 24 }}>
          <defs>
            <radialGradient id="qualityRadarFill" cx="50%" cy="50%" r="70%">
              <stop offset="0%" stopColor={chartToneFill[tone].inner} stopOpacity={0.34} />
              <stop offset="100%" stopColor={chartToneFill[tone].outer} stopOpacity={0.12} />
            </radialGradient>
          </defs>
          <PolarGrid gridType="circle" radialLines stroke="var(--color-border)" strokeOpacity={0.55} />
          <PolarAngleAxis
            dataKey="label"
            tick={{ fill: "var(--color-muted-foreground)", fontSize: 11, fontWeight: 500 }}
          />
          <PolarRadiusAxis angle={90} domain={[0, 100]} tick={false} axisLine={false} />
          <Radar
            dataKey="score"
            stroke={chartToneColor[tone]}
            fill="url(#qualityRadarFill)"
            fillOpacity={1}
            strokeWidth={2.5}
            dot={{ r: 3.5, fill: "var(--color-background)", stroke: chartToneColor[tone], strokeWidth: 2 }}
          />
          <Tooltip
            contentStyle={{
              background: "var(--color-background)",
              border: "1px solid var(--color-border)",
              borderRadius: 8,
              fontSize: 12,
            }}
            formatter={(value) => [`${value}`, "score"]}
          />
        </RadarChart>
      </ResponsiveContainer>
    </div>
  );
}

function ScoreBars({ metrics }: { metrics: ChartMetric[] }) {
  const data = [...metrics].sort((a, b) => a.score - b.score);
  return (
    <div className="h-60 w-full">
      <ResponsiveContainer>
        <BarChart data={data} layout="vertical" margin={{ top: 2, right: 24, bottom: 2, left: 8 }}>
          <XAxis type="number" domain={[0, 100]} hide />
          <YAxis
            type="category"
            dataKey="label"
            width={82}
            tick={{ fill: "var(--color-muted-foreground)", fontSize: 11 }}
            axisLine={false}
            tickLine={false}
          />
          <Tooltip
            cursor={{ fill: "var(--color-muted)" }}
            contentStyle={{
              background: "var(--color-background)",
              border: "1px solid var(--color-border)",
              borderRadius: 8,
              fontSize: 12,
            }}
            formatter={(value) => [`${value}`, "score"]}
          />
          <Bar dataKey="score" radius={[0, 7, 7, 0]} barSize={12}>
            {data.map((entry) => (
              <Cell key={entry.key} fill={chartToneColor[entry.tone]} />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

function EvaluationHero({
  score,
  verdict,
  summary,
  weakest,
  observed,
}: {
  score: number;
  verdict: ReturnType<typeof verdictKey>;
  summary: SummaryMetric[];
  weakest: EvalMetric[];
  observed: EvalMetric[];
}) {
  const { t } = useTranslation("admin");
  const tone = toneForScore(score);
  const review = summary.find((item) => item.key === "review");
  const acceptance = summary.find((item) => item.key === "acceptance");
  const evidence = summary.find((item) => item.key === "evidence");
  const cost = summary.find((item) => item.key === "cost");
  const topWeakness = weakest[0];
  return (
    <div className="grid gap-4">
      <Card>
        <CardContent className="p-4">
          <div className="grid items-center gap-4 lg:grid-cols-[260px_minmax(0,1fr)_420px]">
            <div className="flex items-center gap-3">
              <ScoreDial score={score} size="sm" />
              <div className="min-w-0">
                <p className="text-muted-foreground text-xs font-semibold tracking-wide uppercase">
                  {t("tasks.detail.eval.decision.title")}
                </p>
                <p className={cn("mt-0.5 text-xl font-semibold", toneClass[tone].text)}>
                  {t(`tasks.detail.eval.verdict.${verdict}`)}
                </p>
              </div>
            </div>

            <div className="min-w-0">
              <div className="mb-1.5 flex flex-wrap items-center gap-2">
                {review && (
                  <span
                    className={cn(
                      "rounded-full px-2.5 py-1 text-xs font-semibold",
                      toneClass[review.tone].bg,
                      toneClass[review.tone].text,
                    )}
                  >
                    {review.value}
                  </span>
                )}
                {topWeakness && (
                  <span className="text-muted-foreground text-xs">
                    {t("tasks.detail.eval.decision.mainWeakness")}:{" "}
                    <span className={cn("font-medium", toneClass[topWeakness.tone].text)}>
                      {t(`tasks.detail.eval.metric.${topWeakness.key}`)} {topWeakness.score}
                    </span>
                  </span>
                )}
              </div>
              <p className="text-muted-foreground max-w-2xl text-xs leading-snug">{t("tasks.detail.eval.subtitle")}</p>
            </div>

            <div className="grid grid-cols-3 gap-2">
              {[acceptance, evidence, cost]
                .filter((item): item is SummaryMetric => Boolean(item))
                .map((item) => (
                  <DecisionFact key={item.key} item={item} />
                ))}
            </div>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="p-3">
          <p className="text-muted-foreground mb-2 text-xs font-semibold tracking-wide uppercase">
            {t("tasks.detail.eval.observedTitle")}
          </p>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            {observed.map((metric) => (
              <ObservedPill key={metric.key} metric={metric} />
            ))}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

function ObservedPill({ metric }: { metric: EvalMetric }) {
  const { t } = useTranslation("admin");
  const Icon = metric.icon;
  const style = toneClass[metric.tone];
  return (
    <div className="bg-background/60 flex items-center justify-between gap-2 rounded-md px-2.5 py-1.5">
      <span className="text-muted-foreground flex min-w-0 items-center gap-1.5 text-xs">
        <Icon className={cn("size-3.5 shrink-0", style.text)} />
        <span className="truncate">{t(`tasks.detail.eval.metric.${metric.key}`)}</span>
      </span>
      <span className={cn("text-xs font-semibold tabular-nums", style.text)}>{metric.score ?? "—"}</span>
    </div>
  );
}

function DecisionFact({ item }: { item: SummaryMetric }) {
  const { t } = useTranslation("admin");
  const style = toneClass[item.tone];
  const data = [{ name: item.key, value: item.score, fill: chartToneColor[item.tone] }];
  return (
    <div className="bg-background/60 grid grid-cols-[52px_minmax(0,1fr)] items-center gap-2 rounded-lg px-2.5 py-2">
      <div className="relative size-12">
        <ResponsiveContainer>
          <RadialBarChart data={data} startAngle={90} endAngle={-270} innerRadius="72%" outerRadius="100%" barSize={6}>
            <RadialBar dataKey="value" cornerRadius={8} background={{ fill: "var(--color-muted)" }} />
          </RadialBarChart>
        </ResponsiveContainer>
        <span className={cn("absolute inset-0 flex items-center justify-center text-xs font-semibold", style.text)}>
          {item.value}
        </span>
      </div>
      <div className="min-w-0">
        <p className="truncate text-xs font-medium">{t(`tasks.detail.eval.summary.${item.key}.title`)}</p>
        <p className="text-muted-foreground mt-0.5 line-clamp-2 text-xs leading-snug">{item.detail}</p>
      </div>
    </div>
  );
}

function RubricInsightCard({ metric, estimated }: { metric: EvalMetric; estimated?: boolean }) {
  const { t } = useTranslation("admin");
  const Icon = metric.icon;
  const style = toneClass[metric.tone];
  const value =
    metric.score == null ? t("tasks.detail.eval.pending") : estimated ? `~${metric.score}` : String(metric.score);
  return (
    <div className={cn("rounded-lg border p-3.5", style.border)}>
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className={cn("flex items-center gap-2 text-sm font-medium", style.text)}>
          <Icon className="size-4" />
          {t(`tasks.detail.eval.metric.${metric.key}`)}
        </span>
        <span className={cn("text-sm font-semibold tabular-nums", style.text)}>{value}</span>
      </div>
      <div className="bg-muted mb-2 h-1.5 overflow-hidden rounded-full">
        <div className={cn("h-full rounded-full", style.fill)} style={{ width: `${metric.score ?? 0}%` }} />
      </div>
      {metric.finding && <p className="text-foreground/80 text-xs leading-snug">{metric.finding}</p>}
      {metric.suggestion && (
        <p className="text-muted-foreground mt-1.5 text-xs leading-snug">
          <span className="text-primary font-medium">{t("tasks.detail.eval.suggestionPrefix")}</span>
          {metric.suggestion}
        </p>
      )}
    </div>
  );
}

function RootCausePanel({ items }: { items: RootCauseItem[] }) {
  const { t } = useTranslation("admin");
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{t("tasks.detail.eval.rootCauseTitle")}</CardTitle>
        <CardDescription>{t("tasks.detail.eval.rootCauseSubtitle")}</CardDescription>
      </CardHeader>
      <CardContent>
        <div className="grid gap-3 lg:grid-cols-3">
          {items.map((item, index) => {
            const style = toneClass[item.tone];
            return (
              <div key={`${item.step}:${index}`} className={cn("rounded-lg border p-3.5", style.border)}>
                <div className="flex items-start justify-between gap-2">
                  <p className="text-sm font-medium">{item.title}</p>
                  {item.step > 0 && (
                    <span className={cn("rounded px-1.5 py-0.5 text-xs font-semibold", style.bg, style.text)}>
                      #{item.step}
                    </span>
                  )}
                </div>
                <p className="text-muted-foreground mt-1.5 text-xs leading-snug">{item.detail}</p>
              </div>
            );
          })}
        </div>
      </CardContent>
    </Card>
  );
}

const VERDICT_STYLE = {
  passed: {
    bg: "bg-emerald-500/10",
    border: "border-emerald-500/25",
    text: "text-emerald-600 dark:text-emerald-400",
    icon: CheckCircle2,
  },
  partial: {
    bg: "bg-amber-500/10",
    border: "border-amber-500/25",
    text: "text-amber-600 dark:text-amber-400",
    icon: AlertTriangle,
  },
  failed: {
    bg: "bg-rose-500/10",
    border: "border-rose-500/25",
    text: "text-rose-600 dark:text-rose-400",
    icon: XCircle,
  },
} as const;

function JudgeVerdictBanner({ evalResult }: { evalResult: TaskEvalResult }) {
  const { t } = useTranslation("admin");
  const style = VERDICT_STYLE[evalResult.verdict];
  const Icon = style.icon;
  return (
    <Card className={cn("border", style.border, style.bg)}>
      <CardContent className="p-4">
        <div className="flex flex-wrap items-start gap-3">
          <div className="flex items-center gap-2">
            <Icon className={cn("size-5 shrink-0", style.text)} />
            <span className={cn("text-sm font-semibold", style.text)}>
              {t(`tasks.detail.eval.judgeVerdict.${evalResult.verdict}`)}
            </span>
          </div>
          <span className="text-muted-foreground ml-auto flex items-center gap-1.5 text-xs">
            <Bot className="size-3.5" />
            {t("tasks.detail.eval.judgeVerdict.source")} · {Math.round(evalResult.confidence * 100)}%{" "}
            {t("tasks.detail.eval.judgeVerdict.confidence")}
          </span>
        </div>
        {evalResult.reason && <p className="text-foreground/80 mt-2 text-sm leading-snug">{evalResult.reason}</p>}
      </CardContent>
    </Card>
  );
}

function PendingJudgeCard({ taskId }: { taskId: string }) {
  const { t } = useTranslation("admin");
  const canManage = useAdminAction("tasks.evaluate");
  const mutation = useRequestTaskJudge();
  return (
    <Card className="border-border/60">
      <CardContent className="p-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="bg-muted flex size-9 shrink-0 items-center justify-center rounded-md">
            <Bot className="text-muted-foreground size-4" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium">{t("tasks.detail.eval.pendingJudge.title")}</p>
            <p className="text-muted-foreground text-xs">{t("tasks.detail.eval.pendingJudge.hint")}</p>
          </div>
          <Button
            size="sm"
            variant="outline"
            disabled={!canManage || mutation.isPending}
            className="shrink-0"
            onClick={() => mutation.mutate(taskId)}
          >
            {mutation.isPending ? (
              <>
                <Loader2 className="size-3.5 animate-spin" />
                {t("tasks.detail.eval.pendingJudge.running")}
              </>
            ) : (
              t("tasks.detail.eval.pendingJudge.action")
            )}
          </Button>
        </div>
        {mutation.isError && (
          <p className="text-destructive mt-2 text-xs">{t("tasks.detail.eval.pendingJudge.error")}</p>
        )}
      </CardContent>
    </Card>
  );
}

export function EvalPanel({ task, steps }: { task: AdminTaskDetail; steps: AdminTaskStep[] | undefined }) {
  const { t } = useTranslation("admin");
  const { navigate } = useRouter();
  const rows = steps ?? [];
  const { observed, judged } = buildMetrics(task, rows, t);
  const rootCauseItems = buildRootCauseItems(rows, t);
  const score = overallScore([...observed, ...judged]);
  const verdict = verdictKey(score);
  const judgedChart = judged.map((metric) => toChartMetric(metric, t(`tasks.detail.eval.metric.${metric.key}`)));
  const summaryMetrics = buildSummaryMetrics({ task, steps: rows, judged, observed, t });
  const weakestMetrics = [...judged].sort((a, b) => (a.score ?? 0) - (b.score ?? 0)).slice(0, 3);

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-end">
        <Button
          variant="ghost"
          size="sm"
          className="text-muted-foreground h-7 gap-1.5 text-xs"
          onClick={() => navigate("/admin/evaluations")}
        >
          <ExternalLink className="size-3.5" />
          {t("tasks.detail.eval.viewInEvaluations")}
        </Button>
      </div>
      {task.evalResult ? (
        <JudgeVerdictBanner evalResult={task.evalResult} />
      ) : !task.isActive ? (
        <PendingJudgeCard taskId={task.id} />
      ) : null}
      <EvaluationHero
        score={score}
        verdict={verdict}
        summary={summaryMetrics}
        weakest={weakestMetrics}
        observed={observed}
      />

      {task.evalResult && (
        <p className="text-muted-foreground flex items-center gap-1.5 text-xs">
          <Bot className="size-3.5 shrink-0" />
          {t("tasks.detail.eval.heuristicNote")}
        </p>
      )}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">{t("tasks.detail.eval.rubricTitle")}</CardTitle>
          <CardDescription>{t("tasks.detail.eval.rubricSubtitle")}</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
            <div className="border-border/60 rounded-lg border p-3">
              <p className="text-muted-foreground mb-2 text-xs font-semibold tracking-wide uppercase">
                {t("tasks.detail.eval.chart.radar")}
              </p>
              <QualityRadar metrics={judgedChart} />
            </div>
            <div className="border-border/60 rounded-lg border p-3">
              <p className="text-muted-foreground mb-2 text-xs font-semibold tracking-wide uppercase">
                {t("tasks.detail.eval.chart.weakness")}
              </p>
              <ScoreBars metrics={judgedChart} />
            </div>
          </div>
          <div className="mt-4 grid gap-3 lg:grid-cols-3">
            {judged.map((metric) => (
              <RubricInsightCard key={metric.key} metric={metric} estimated />
            ))}
          </div>
        </CardContent>
      </Card>

      <RootCausePanel items={rootCauseItems} />
    </div>
  );
}
