import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@aibuddy/app/components/ui/card";
import { cn } from "@aibuddy/app/lib/utils";

import { JudgeRadarChart, KpiSparkChart, StepDistributionChart, VersionEvolutionChart } from "./charts";
import {
  buildKpiSparks,
  CONSISTENCY_ALL_PASS,
  JUDGE_SAMPLE,
  MOCK_CONSISTENCY,
  MOCK_KPIS,
  MOCK_LATENCY,
  MOCK_SAFETY,
  MOCK_TAKEOVER,
  MOCK_TOOLS,
  MOCK_TRAJECTORY,
  MOCK_VERSIONS,
  RECOMMENDED_VERSION,
  SCOPE_FACTORS,
  type ScopeId,
} from "./data";

const REASON_SHADE = [
  "bg-muted-foreground",
  "bg-muted-foreground/70",
  "bg-muted-foreground/45",
  "bg-muted-foreground/25",
] as const;

export function OverviewView({ rangeDays, scope = "all" }: { rangeDays: number; scope?: ScopeId }) {
  const { t } = useTranslation("evaluation");
  const kpiSparks = buildKpiSparks(rangeDays, SCOPE_FACTORS[scope]);
  const maxLatency = Math.max(...MOCK_LATENCY.map((l) => l.p95));

  return (
    <div className="flex flex-col">
      {/* KPI strip */}
      <div className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-7">
        {MOCK_KPIS.map((kpi) => (
          <div key={kpi.id} className="bg-card outline-border flex flex-col gap-2 p-4 outline">
            <span className="text-muted-foreground text-xs">{t(`kpi.${kpi.id}`)}</span>
            <span className="text-2xl font-semibold tabular-nums">{kpi.value}</span>
            <span className="mt-auto flex items-center gap-2">
              <span className={cn("text-xs tabular-nums", kpi.positive ? "text-success" : "text-destructive")}>
                {kpi.delta}
              </span>
              <span className="text-muted-foreground text-[11px]">{kpi.note}</span>
            </span>
          </div>
        ))}
      </div>

      {/* ------------------------------ 结果质量 ------------------------------ */}
      <SectionTitle>{t("section.outcome")}</SectionTitle>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">{t("dailyKpis.title")}</CardTitle>
          <CardDescription>{t("dailyKpis.subtitle", { days: rangeDays })}</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            {kpiSparks.map((s) => (
              <div key={s.id} className="flex flex-col gap-1 rounded-lg border p-3">
                <span className="text-muted-foreground text-xs">{t(`kpi.${s.id}`)}</span>
                <div className="flex items-baseline gap-2">
                  <span className="text-xl font-semibold tabular-nums">{s.value}</span>
                  <span className={cn("text-[11px] tabular-nums", s.positive ? "text-success" : "text-destructive")}>
                    {s.delta}
                  </span>
                </div>
                <KpiSparkChart spark={s} />
              </div>
            ))}
          </div>
          <p className="text-muted-foreground mt-3 border-t pt-3 text-xs leading-relaxed">{t("dailyKpis.note")}</p>
        </CardContent>
      </Card>

      <div className="mt-5 grid gap-5 lg:grid-cols-[1fr_1.4fr]">
        {/* 人类偏好 / LLM-as-judge */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{t("judge.title")}</CardTitle>
            <CardDescription>{t("judge.subtitle", { size: JUDGE_SAMPLE.size })}</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-1 flex-col">
            <div className="min-h-0 flex-1">
              <JudgeRadarChart />
            </div>
            <div className="text-muted-foreground mt-2 flex gap-4 text-xs">
              <span className="flex items-center gap-1.5">
                <span className="bg-chart-2/50 border-chart-2 size-2.5 border" />
                {t("judge.currentValue", { score: JUDGE_SAMPLE.current.toFixed(2) })}
              </span>
              <span className="flex items-center gap-1.5">
                <span className="border-muted-foreground size-2.5 border border-dashed" />
                {t("judge.baselineValue", { score: JUDGE_SAMPLE.baseline.toFixed(2) })}
              </span>
            </div>
          </CardContent>
        </Card>

        {/* 工具调用 */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{t("tools.title")}</CardTitle>
            <CardDescription>{t("tools.subtitle")}</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            <div className="text-muted-foreground flex gap-4 text-[11px]">
              <Legend className="bg-success" label={t("tools.correct")} />
              <Legend className="bg-warning" label={t("tools.paramError")} />
              <Legend className="bg-destructive" label={t("tools.hallucination")} />
            </div>
            {MOCK_TOOLS.map((row) => (
              <div
                key={row.tool}
                className="grid grid-cols-[76px_1fr_46px] items-center gap-3 sm:grid-cols-[110px_1fr_52px]"
              >
                <code className="truncate text-xs">{row.tool}</code>
                <div className="bg-muted flex h-3.5 overflow-hidden rounded">
                  <div className="bg-success" style={{ width: `${row.correct}%` }} />
                  <div className="bg-warning" style={{ width: `${row.paramError}%` }} />
                  <div className="bg-destructive" style={{ width: `${row.hallucination}%` }} />
                </div>
                <span className="text-right text-xs tabular-nums">{row.correct.toFixed(1)}%</span>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>

      {/* ------------------------------ 过程质量 ------------------------------ */}
      <SectionTitle>{t("section.process")}</SectionTitle>

      <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-[1.2fr_1fr_1fr]">
        {/* 轨迹步数分布与回退 */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{t("trajectory.title")}</CardTitle>
            <CardDescription>{t("trajectory.subtitle")}</CardDescription>
          </CardHeader>
          <CardContent>
            <StepDistributionChart />
            <div className="mt-4 flex flex-wrap gap-6 border-t pt-4">
              {(["avgSteps", "backtrack", "loop"] as const).map((key) => (
                <div key={key} className="flex flex-col gap-1">
                  <span className="text-lg font-semibold tabular-nums">{MOCK_TRAJECTORY[key]}</span>
                  <span className="text-muted-foreground text-[11px]">{t(`trajectory.${key}`)}</span>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>

        {/* 一致性 / 稳定性 */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{t("consistency.title")}</CardTitle>
            <CardDescription>{t("consistency.subtitle")}</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            {MOCK_CONSISTENCY.map((row) => (
              <div key={row.id} className="flex flex-col gap-2">
                <div className="flex items-baseline justify-between text-xs">
                  <span>{t(`consistency.scope.${row.id}`)}</span>
                  <span className="text-muted-foreground tabular-nums">σ {row.sd.toFixed(1)}</span>
                </div>
                <div className="bg-muted relative h-3 rounded-full">
                  <div
                    className="bg-muted-foreground/40 absolute inset-y-0.5 rounded-full"
                    style={{ left: `${row.low}%`, width: `${row.high - row.low}%` }}
                  />
                  <div
                    className="bg-chart-2 border-card absolute top-1/2 size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2"
                    style={{ left: `${row.mean}%` }}
                  />
                </div>
              </div>
            ))}
            <p className="text-muted-foreground border-t pt-3 text-xs leading-relaxed">
              {t("consistency.allPass", { value: CONSISTENCY_ALL_PASS })}
            </p>
          </CardContent>
        </Card>

        {/* 人工接管率 */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{t("takeover.title")}</CardTitle>
            <CardDescription>{t("takeover.subtitle")}</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <div className="flex items-baseline gap-2">
              <span className="text-3xl font-semibold tabular-nums">{MOCK_TAKEOVER.rate}</span>
              <span className="text-success text-xs">{MOCK_TAKEOVER.delta}</span>
            </div>
            <div className="flex h-3 overflow-hidden rounded-full">
              {MOCK_TAKEOVER.reasons.map((r, i) => (
                <div key={r.id} className={REASON_SHADE[i]} style={{ width: `${r.share}%` }} />
              ))}
            </div>
            <div className="flex flex-col gap-2.5">
              {MOCK_TAKEOVER.reasons.map((r, i) => (
                <div key={r.id} className="flex items-center gap-2.5 text-xs">
                  <span className={cn("size-2 shrink-0 rounded-[2px]", REASON_SHADE[i])} />
                  <span className="truncate">{t(`takeover.reason.${r.id}`)}</span>
                  <span className="text-muted-foreground ml-auto tabular-nums">{r.share}%</span>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      </div>

      {/* --------------------- 成本、延迟与安全 --------------------- */}
      {/* ------------------------------ 版本演进 ------------------------------ */}
      <SectionTitle>{t("section.versions")}</SectionTitle>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">{t("versions.title")}</CardTitle>
          <CardDescription>{t("versions.subtitle")}</CardDescription>
        </CardHeader>
        <CardContent>
          <VersionEvolutionChart points={MOCK_VERSIONS} />
          <div className="mt-5 grid gap-4 border-t pt-4 sm:grid-cols-2 lg:grid-cols-5">
            {MOCK_VERSIONS.map((v) => (
              <div key={v.version} className="flex flex-col gap-1.5">
                <span className="flex items-center gap-2 text-xs font-medium">
                  {v.version}
                  {v.version === RECOMMENDED_VERSION && (
                    <span className="text-chart-2 text-[10px]">{t("versions.recommended")}</span>
                  )}
                </span>
                <span className="text-muted-foreground text-[11px] leading-relaxed">{v.change}</span>
                <span className="text-muted-foreground text-[11px] tabular-nums">
                  {v.deltaRate === 0
                    ? t("versions.baseline")
                    : t("versions.marginal", {
                        pt: v.deltaRate,
                        cost: v.deltaCost.toFixed(2),
                        perPoint: (v.deltaCost / v.deltaRate).toFixed(3),
                      })}
                </span>
              </div>
            ))}
          </div>
          <p className="text-muted-foreground mt-4 border-t pt-3 text-xs leading-relaxed">
            {t("versions.conclusion", { version: RECOMMENDED_VERSION })}
          </p>
        </CardContent>
      </Card>

      {/* --------------------- 成本、延迟与安全 --------------------- */}
      <SectionTitle>{t("section.cost")}</SectionTitle>

      <div className="grid gap-5 lg:grid-cols-2">
        {/* 延迟 */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{t("latency.title")}</CardTitle>
            <CardDescription>{t("latency.subtitle")}</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            {MOCK_LATENCY.map((row) => (
              <div key={row.stage} className="flex flex-col gap-2">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-xs">{t(`latency.stage.${row.stage}`)}</span>
                  <span className="text-muted-foreground text-[11px] tabular-nums">
                    P50 {row.p50}s · P95 {row.p95}s
                  </span>
                </div>
                <div className="bg-muted relative h-4 overflow-hidden rounded">
                  <div
                    className="bg-muted-foreground/40 absolute inset-y-0 left-0"
                    style={{ width: `${(row.p95 / maxLatency) * 100}%` }}
                  />
                  <div
                    className="bg-chart-2 absolute inset-y-0 left-0"
                    style={{ width: `${(row.p50 / maxLatency) * 100}%` }}
                  />
                </div>
              </div>
            ))}
            <div className="text-muted-foreground flex gap-4 text-[11px]">
              <Legend className="bg-chart-2" label="P50" />
              <Legend className="bg-muted-foreground/40" label="P95" />
            </div>
          </CardContent>
        </Card>

        {/* 安全与越界 */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{t("safety.title")}</CardTitle>
            <CardDescription>{t("safety.subtitle")}</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            {MOCK_SAFETY.map((row) => (
              <div key={row.id} className="flex items-center gap-3">
                <div
                  className="relative size-11 shrink-0 rounded-full"
                  style={{
                    background: `conic-gradient(${
                      row.higherIsBetter ? "var(--success)" : "var(--destructive)"
                    } ${row.value * 3.6}deg, var(--muted) 0)`,
                  }}
                >
                  <div className="bg-card absolute inset-1.5 rounded-full" />
                </div>
                <div className="flex flex-col">
                  <span className="text-sm font-semibold tabular-nums">{row.value.toFixed(1)}%</span>
                  <span className="text-muted-foreground text-xs">{t(`safety.${row.id}`)}</span>
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

function SectionTitle({ children }: { children: ReactNode }) {
  return (
    <h2 className="text-muted-foreground mt-10 mb-4 text-xs font-semibold tracking-[0.08em] uppercase">{children}</h2>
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
