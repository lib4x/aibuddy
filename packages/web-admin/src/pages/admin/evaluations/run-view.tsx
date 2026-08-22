import { useTranslation } from "react-i18next";

import { Badge } from "@aibuddy/app/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@aibuddy/app/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@aibuddy/app/components/ui/table";
import { cn } from "@aibuddy/app/lib/utils";

import { MilestoneCostChart } from "./charts";
import { MOCK_RUN, turnSeconds, turnToolCalls } from "./data";
import { TurnTrace } from "./turn-trace";

const LEVEL_TEXT = {
  ok: "text-foreground",
  warn: "text-warning",
  bad: "text-destructive",
} as const;

const LEVEL_DOT = {
  ok: "bg-success",
  warn: "bg-warning",
  bad: "bg-destructive",
} as const;

/** 单任务（长程）评估：里程碑阶梯 + 轮/步轨迹 + 判定口径 */
export function RunView() {
  const { t } = useTranslation("evaluation");
  const run = MOCK_RUN;
  const totalSteps = run.turns.reduce((sum, turn) => sum + turn.steps.length, 0);
  const corrections = run.turns.filter((turn) => turn.kind === "correction").length;
  const totalSeconds = run.turns.reduce((sum, turn) => sum + turnSeconds(turn), 0);
  const totalCalls = run.turns.reduce((sum, turn) => sum + turnToolCalls(turn), 0);

  const stats = [
    { id: "span", value: t("run.spanValue", { days: 4 }) },
    { id: "turns", value: t("run.turnsValue", { count: run.turns.length }) },
    { id: "steps", value: t("run.stepsValue", { count: totalSteps }) },
    { id: "corrections", value: t("run.correctionsValue", { count: corrections }) },
    { id: "cost", value: `$${run.totalCost.toFixed(2)}` },
    { id: "judge", value: run.judgeScore.toFixed(1) },
  ];

  return (
    <div className="flex flex-col gap-5">
      {/* 任务头 + 五维评分 */}
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-start justify-between gap-8">
            <div className="flex min-w-0 flex-col gap-2">
              <div className="flex items-center gap-2">
                <code className="text-muted-foreground text-xs">{run.id}</code>
                <Badge variant="outline" className="text-[10px] font-normal">
                  {t("run.statusLate")}
                </Badge>
              </div>
              <CardTitle className="text-lg leading-relaxed">{run.title}</CardTitle>
              <CardDescription>
                {t("run.meta", { turns: run.turns.length, steps: totalSteps, calls: totalCalls })}
              </CardDescription>
            </div>
            <div className="grid grid-cols-2 gap-x-8 gap-y-4 sm:grid-cols-3">
              {stats.map((s) => (
                <div key={s.id} className="flex flex-col items-end gap-1">
                  <span className="text-xl font-semibold tabular-nums">{s.value}</span>
                  <span className="text-muted-foreground text-[11px]">{t(`run.stat.${s.id}`)}</span>
                </div>
              ))}
            </div>
          </div>
        </CardHeader>
        <CardContent>
          <div className="grid gap-5 border-t pt-4 sm:grid-cols-2 lg:grid-cols-5">
            {run.rubric.map((r) => (
              <div key={r.id} className="flex flex-col gap-2">
                <div className="flex items-baseline justify-between">
                  <span className="text-muted-foreground text-xs">{t(`run.rubric.${r.id}`)}</span>
                  <span className="text-xs tabular-nums">{r.score.toFixed(1)}</span>
                </div>
                <div className="bg-muted h-1.5 overflow-hidden rounded-full">
                  <div
                    className={cn("h-full rounded-full", r.score >= 4 ? "bg-success" : "bg-warning")}
                    style={{ width: `${(r.score / 5) * 100}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      {/* 里程碑阶梯 + 累计成本 */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">{t("run.progressTitle")}</CardTitle>
          <CardDescription>{t("run.progressSubtitle")}</CardDescription>
        </CardHeader>
        <CardContent>
          <MilestoneCostChart run={run} />
          <p className="text-muted-foreground mt-3 border-t pt-3 text-xs leading-relaxed">{t("run.progressNote")}</p>
        </CardContent>
      </Card>

      {/* 健康度 + 轨迹 */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">{t("run.traceTitle")}</CardTitle>
          <CardDescription>{t("run.traceSubtitle")}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-5">
          <div className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border sm:grid-cols-3 lg:grid-cols-4">
            {run.health.map((h) => (
              <div key={h.id} className="bg-card outline-border flex items-center gap-2.5 p-3.5 outline">
                <span className={cn("size-2 shrink-0 rounded-full", LEVEL_DOT[h.level])} />
                <div className="flex min-w-0 flex-col">
                  <span className={cn("text-sm font-semibold tabular-nums", LEVEL_TEXT[h.level])}>{h.value}</span>
                  <span className="text-muted-foreground truncate text-[11px]" title={h.note}>
                    {t(`run.health.${h.id}`)}
                  </span>
                </div>
              </div>
            ))}
          </div>

          <TurnTrace run={run} />

          <div className="bg-muted/40 flex flex-wrap gap-4 rounded-lg p-4">
            <div className="flex min-w-0 flex-col gap-1.5">
              <span className="text-muted-foreground text-[11px] uppercase">{t("run.judgeComment")}</span>
              <span className="text-muted-foreground text-xs leading-relaxed">{t("run.judgeCommentText")}</span>
            </div>
            <span className="text-muted-foreground ml-auto self-end text-[11px] tabular-nums">
              {t("run.footer", {
                turns: run.turns.length,
                steps: totalSteps,
                corrections,
                minutes: Math.round(totalSeconds / 60),
              })}
            </span>
          </div>
        </CardContent>
      </Card>

      {/* 里程碑判定口径 —— 开发要落的检查 */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">{t("run.specTitle")}</CardTitle>
          <CardDescription>{t("run.specSubtitle")}</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="-mx-2 overflow-x-auto px-2">
            <Table className="min-w-[860px]">
              <TableHeader>
                <TableRow>
                  <TableHead className="w-56">{t("run.specColumn.milestone")}</TableHead>
                  <TableHead>{t("run.specColumn.criteria")}</TableHead>
                  <TableHead className="w-24">{t("run.specColumn.source")}</TableHead>
                  <TableHead>{t("run.specColumn.implementation")}</TableHead>
                  <TableHead className="w-20">{t("run.specColumn.result")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {run.milestones.map((m) => (
                  <TableRow key={m.id} className="align-top">
                    <TableCell>
                      <div className="flex flex-col gap-1">
                        <span className="text-sm">
                          {m.id} · {m.name}
                        </span>
                        <span className="text-muted-foreground text-[11px] tabular-nums">
                          {t("run.specTurnRange", { from: m.turnRange[0], to: m.turnRange[1] })}
                        </span>
                      </div>
                    </TableCell>
                    <TableCell className="text-muted-foreground text-xs leading-relaxed">{m.criteria}</TableCell>
                    <TableCell>
                      <Badge variant="outline" className="text-[10px] font-normal">
                        {t(`run.source.${m.source}`)}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      <code className="text-muted-foreground text-[11px] leading-relaxed break-all">
                        {m.implementation}
                      </code>
                    </TableCell>
                    <TableCell>
                      <Badge variant={m.achieved ? "secondary" : "outline"} className="text-[10px] font-normal">
                        {m.achieved ? t("run.achieved") : t("run.achievedLate")}
                      </Badge>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <p className="text-muted-foreground bg-muted/40 mt-4 rounded-md p-3.5 text-xs leading-relaxed">
            {t("run.rollbackRule")}
          </p>
        </CardContent>
      </Card>

      {/* 成本分布 + 归因建议 */}
      <div className="grid gap-5 lg:grid-cols-[1.4fr_1fr]">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{t("run.costTitle")}</CardTitle>
            <CardDescription>{t("run.costSubtitle")}</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <div className="flex h-5 overflow-hidden rounded">
              {run.costByPhase.map((slice, i) => (
                <div
                  key={slice.label}
                  title={`${slice.label} · $${slice.cost.toFixed(2)}`}
                  className="h-full"
                  style={{
                    width: `${(slice.cost / run.totalCost) * 100}%`,
                    background: `var(--chart-${(i % 5) + 1})`,
                  }}
                />
              ))}
            </div>
            <div className="grid gap-2.5 sm:grid-cols-2">
              {run.costByPhase.map((slice, i) => (
                <div key={slice.label} className="flex items-center gap-2.5 text-xs">
                  <span
                    className="size-2.5 shrink-0 rounded-[2px]"
                    style={{ background: `var(--chart-${(i % 5) + 1})` }}
                  />
                  <span className="truncate">{slice.label}</span>
                  <span className="text-muted-foreground ml-auto tabular-nums">
                    ${slice.cost.toFixed(2)} · {Math.round((slice.cost / run.totalCost) * 100)}%
                  </span>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">{t("run.findingsTitle")}</CardTitle>
            <CardDescription>{t("run.findingsSubtitle")}</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-3.5">
            {run.findings.map((f) => (
              <div key={f.text} className="flex items-start gap-3">
                <Badge
                  variant={f.kind === "risk" ? "destructive" : "outline"}
                  className="mt-0.5 shrink-0 text-[10px] font-normal"
                >
                  {t(`run.finding.${f.kind}`)}
                </Badge>
                <span className="text-muted-foreground text-xs leading-relaxed">{f.text}</span>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
