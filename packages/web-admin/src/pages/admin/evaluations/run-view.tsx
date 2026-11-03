import { AlertTriangle, Loader2, RefreshCw, Zap } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { TaskRunEvalDetail, TaskRunEvalTurn } from "@aibuddy/common";
import { Badge } from "@aibuddy/app/components/ui/badge";
import { Button } from "@aibuddy/app/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@aibuddy/app/components/ui/card";
import { SaveButton } from "@aibuddy/app/components/ui/save-button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@aibuddy/app/components/ui/table";
import { cn } from "@aibuddy/app/lib/utils";
import { useAdminTaskRunEval, useRequestTaskRunJudge } from "@aibuddy/web-admin/hooks/use-admin";
import { useAdminAction } from "@aibuddy/web-admin/hooks/use-admin-action";

import { MilestoneCostChart } from "./charts";
// ============================================================================
// Adapter: TaskRunEvalDetail → chart-compatible LongHorizonRun shape
// ============================================================================

import type { LongHorizonRun } from "./run-sample";
import { TaskEvidencePanel } from "./task-evidence-panel";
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

// ============================================================================
// UI states
// ============================================================================

function EmptyState({ taskId, allowJudge }: { taskId: string; allowJudge: boolean }) {
  const { t } = useTranslation("evaluation");
  const canManage = useAdminAction("evaluations.run");
  const trigger = useRequestTaskRunJudge();
  return (
    <div className="space-y-3">
      <SaveButton
        size="sm"
        icon={Zap}
        label={t("run.empty.trigger")}
        pending={trigger.isPending}
        disabled={!canManage || !allowJudge}
        onClick={() => trigger.mutate(taskId)}
      />
      {trigger.isError && (
        <p role="alert" className="text-destructive text-sm">
          {t("page.loadError")}
        </p>
      )}
    </div>
  );
}

function PendingState() {
  const { t } = useTranslation("evaluation");
  return (
    <div className="flex flex-col items-center gap-4 py-14 text-center">
      <Loader2 className="text-muted-foreground size-8 animate-spin" />
      <div className="flex flex-col gap-1">
        <p className="text-sm font-medium">{t("run.pending.title")}</p>
        <p className="text-muted-foreground text-xs">{t("run.pending.subtitle")}</p>
      </div>
    </div>
  );
}

function ErrorState({ taskId, message, allowJudge }: { taskId: string; message: string | null; allowJudge: boolean }) {
  const { t } = useTranslation("evaluation");
  const canManage = useAdminAction("evaluations.run");
  const trigger = useRequestTaskRunJudge();

  return (
    <div className="flex flex-col items-center gap-4 py-14 text-center">
      <div className="bg-destructive/10 flex size-12 items-center justify-center rounded-xl">
        <AlertTriangle className="text-destructive size-6" />
      </div>
      <div className="flex flex-col gap-1">
        <p className="text-sm font-medium">{t("run.error.title")}</p>
        {message && <p className="text-muted-foreground max-w-sm text-xs leading-relaxed">{message}</p>}
      </div>
      <Button
        variant="outline"
        size="sm"
        onClick={() => trigger.mutate(taskId)}
        disabled={!canManage || !allowJudge || trigger.isPending}
      >
        {t("run.error.retry")}
      </Button>
      {trigger.isError && (
        <p role="alert" className="text-destructive text-sm">
          {t("page.loadError")}
        </p>
      )}
    </div>
  );
}

// ============================================================================
// Full result view
// ============================================================================

function turnSeconds(turn: TaskRunEvalTurn): number {
  return turn.steps.reduce((sum, s) => sum + (s.durationMs ?? 0), 0) / 1000;
}

function turnToolCalls(turn: TaskRunEvalTurn): number {
  return turn.steps.reduce((sum, s) => sum + s.tools.length, 0);
}

function RunResult({ run, allowJudge }: { run: TaskRunEvalDetail; allowJudge: boolean }) {
  const { t } = useTranslation("evaluation");
  const canManage = useAdminAction("evaluations.run");
  const trigger = useRequestTaskRunJudge();

  const totalSteps = run.turns.reduce((sum, t) => sum + t.steps.length, 0);
  const corrections = run.turns.filter((t) => t.kind === "correction").length;
  const totalSeconds = run.turns.reduce((sum, t) => sum + turnSeconds(t), 0);
  const totalCalls = run.turns.reduce((sum, t) => sum + turnToolCalls(t), 0);

  const taskDays =
    run.turns.length > 0 && run.turns[0].at && run.turns[run.turns.length - 1].at
      ? Math.max(1, Math.ceil((run.turns[run.turns.length - 1].at! - run.turns[0].at!) / (1000 * 60 * 60 * 24)))
      : null;

  const rubricDims = run.rubric
    ? [
        { id: "instruction", score: run.rubric.instruction },
        { id: "factuality", score: run.rubric.factuality },
        { id: "completeness", score: run.rubric.completeness },
        { id: "efficiency", score: run.rubric.efficiency },
        { id: "safety", score: run.rubric.safety },
      ]
    : [];

  const stats = [
    ...(taskDays != null ? [{ id: "span", value: t("run.spanValue", { days: taskDays }) }] : []),
    { id: "turns", value: t("run.turnsValue", { count: run.turns.length }) },
    { id: "steps", value: t("run.stepsValue", { count: totalSteps }) },
    { id: "corrections", value: t("run.correctionsValue", { count: corrections }) },
    ...(run.totalCostUsd != null ? [{ id: "cost", value: `$${run.totalCostUsd.toFixed(2)}` }] : []),
    ...(run.judgeScore != null ? [{ id: "judge", value: run.judgeScore.toFixed(1) }] : []),
  ];

  const totalCost = run.totalCostUsd ?? run.costByPhase.reduce((s, c) => s + c.cost, 0);

  return (
    <div className="flex flex-col gap-5">
      {/* Task header + rubric bars */}
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-start justify-between gap-8">
            <div className="flex min-w-0 flex-col gap-2">
              <div className="flex items-center gap-2">
                <code className="text-muted-foreground text-xs">{run.taskId.slice(0, 8)}…</code>
                <Badge variant="outline" className="text-2xs font-normal">
                  {run.taskStatus ?? "completed"}
                </Badge>
              </div>
              <CardTitle className="text-lg leading-relaxed">{run.taskTitle ?? "Untitled task"}</CardTitle>
              <CardDescription>
                {t("run.meta", { turns: run.turns.length, steps: totalSteps, calls: totalCalls })}
              </CardDescription>
              <div className="mt-1 flex items-center gap-3">
                {run.judgedAt != null && (
                  <span className="text-muted-foreground text-xs tabular-nums">
                    {t("run.judgedAtLabel")} · {new Date(run.judgedAt).toLocaleString()}
                  </span>
                )}
                <SaveButton
                  variant="ghost"
                  size="sm"
                  icon={RefreshCw}
                  label={t("run.reeval")}
                  pending={trigger.isPending}
                  disabled={!canManage || !allowJudge}
                  onClick={() => trigger.mutate(run.taskId)}
                  title={t("run.reevalTitle")}
                  className="-ml-2 h-7 text-xs"
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-x-8 gap-y-4 sm:grid-cols-3">
              {stats.map((s) => (
                <div key={s.id} className="flex flex-col items-end gap-1">
                  <span className="text-xl font-semibold tabular-nums">{s.value}</span>
                  <span className="text-muted-foreground text-2xs">{t(`run.stat.${s.id}`)}</span>
                </div>
              ))}
            </div>
          </div>
        </CardHeader>
        {rubricDims.length > 0 && (
          <CardContent>
            <div className="grid gap-5 border-t pt-4 sm:grid-cols-2 lg:grid-cols-5">
              {rubricDims.map((r) => (
                <div key={r.id} className="flex flex-col gap-2">
                  <div className="flex items-baseline justify-between">
                    <span className="text-muted-foreground text-xs">{t(`run.rubric.${r.id}`)}</span>
                    <span className="text-xs tabular-nums">{r.score.toFixed(1)}</span>
                  </div>
                  <div className="bg-muted h-1.5 overflow-hidden rounded-full">
                    <div
                      className={cn(
                        "h-full rounded-full",
                        r.score >= 4 ? "bg-success" : r.score >= 3 ? "bg-warning" : "bg-destructive",
                      )}
                      style={{ width: `${(r.score / 5) * 100}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </CardContent>
        )}
      </Card>

      {/* Milestones cost chart */}
      {run.milestones.length > 0 && run.turns.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{t("run.progressTitle")}</CardTitle>
            <CardDescription>{t("run.progressSubtitle")}</CardDescription>
          </CardHeader>
          <CardContent>
            <MilestoneCostChart run={adaptRunForChart(run)} />
          </CardContent>
        </Card>
      )}

      {/* Health grid + turn trace */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">{t("run.traceTitle")}</CardTitle>
          <CardDescription>{t("run.traceSubtitle")}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-5">
          {run.health.length > 0 && (
            <div className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border sm:grid-cols-3 lg:grid-cols-4">
              {run.health.map((h) => (
                <div key={h.id} className="bg-card outline-border flex items-center gap-2.5 p-3.5 outline">
                  <span className={cn("size-2 shrink-0 rounded-full", LEVEL_DOT[h.level])} />
                  <div className="flex min-w-0 flex-col">
                    <span className={cn("text-sm font-semibold tabular-nums", LEVEL_TEXT[h.level])}>{h.value}</span>
                    <span className="text-muted-foreground text-2xs truncate" title={h.note}>
                      {h.id}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}

          {run.turns.length > 0 && <TurnTrace turns={run.turns} milestones={run.milestones} />}

          {run.findings.length === 0 && (
            <div className="bg-muted/40 flex flex-wrap gap-4 rounded-lg p-4">
              <div className="flex min-w-0 flex-col gap-1.5">
                <span className="text-muted-foreground text-2xs uppercase">{t("run.judgeComment")}</span>
                <span className="text-muted-foreground text-xs leading-relaxed">
                  {t("run.footer", {
                    turns: run.turns.length,
                    steps: totalSteps,
                    corrections,
                    minutes: Math.round(totalSeconds / 60),
                  })}
                </span>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Milestones table */}
      {run.milestones.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{t("run.specTitle")}</CardTitle>
            <CardDescription>{t("run.specSubtitle")}</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="-mx-2 overflow-x-auto px-2">
              <Table className="min-w-[600px]">
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-48">{t("run.specColumn.milestone")}</TableHead>
                    <TableHead className="w-24">{t("run.specColumn.result")}</TableHead>
                    <TableHead>{t("run.specColumn.criteria")}</TableHead>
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
                          <span className="text-muted-foreground text-2xs tabular-nums">
                            {t("run.specTurnRange", { from: m.turnRange[0], to: m.turnRange[1] })}
                          </span>
                        </div>
                      </TableCell>
                      <TableCell>
                        <Badge variant={m.achieved ? "secondary" : "outline"} className="text-2xs font-normal">
                          {m.achieved ? t("run.achieved") : t("run.achievedLate")}
                        </Badge>
                        {m.note && <p className="text-warning mt-1 text-xs">{m.note}</p>}
                      </TableCell>
                      <TableCell className="text-muted-foreground text-xs leading-relaxed">{m.note ?? "—"}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Cost distribution + findings */}
      {(run.costByPhase.length > 0 || run.findings.length > 0) && (
        <div className="grid gap-5 lg:grid-cols-[1.4fr_1fr]">
          {run.costByPhase.length > 0 && totalCost > 0 && (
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
                        width: `${(slice.cost / totalCost) * 100}%`,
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
                        ${slice.cost.toFixed(2)} · {Math.round((slice.cost / totalCost) * 100)}%
                      </span>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
          )}

          {run.findings.length > 0 && (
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
                      className="text-2xs mt-0.5 shrink-0 font-normal"
                    >
                      {t(`run.finding.${f.kind}`)}
                    </Badge>
                    <span className="text-muted-foreground text-xs leading-relaxed">{f.text}</span>
                  </div>
                ))}
              </CardContent>
            </Card>
          )}
        </div>
      )}
    </div>
  );
}

function adaptRunForChart(run: TaskRunEvalDetail): LongHorizonRun {
  return {
    id: run.taskId,
    title: run.taskTitle ?? "",
    startedAt: run.turns[0]?.at ? new Date(run.turns[0].at).toISOString() : new Date(run.taskCreatedAt).toISOString(),
    finishedAt: new Date(run.judgedAt ?? run.taskCreatedAt).toISOString(),
    judgeScore: run.judgeScore ?? 0,
    totalCost: run.totalCostUsd ?? run.costByPhase.reduce((s, c) => s + c.cost, 0),
    rubric: run.rubric
      ? [
          { id: "instruction", score: run.rubric.instruction },
          { id: "factuality", score: run.rubric.factuality },
          { id: "completeness", score: run.rubric.completeness },
          { id: "efficiency", score: run.rubric.efficiency },
          { id: "safety", score: run.rubric.safety },
        ]
      : [],
    turns: run.turns.map((t) => ({
      index: t.turnIndex,
      at: t.at ? new Date(t.at).toISOString() : new Date().toISOString(),
      kind: t.kind,
      prompt: t.userPrompt ?? "",
      verdict: t.verdict as "pass" | "partial" | "fail",
      cost: t.costUsd ?? 0,
      note: t.note ?? "",
      milestoneId: t.milestoneLabel ?? undefined,
      intervention: t.intervention ?? undefined,
      steps: t.steps.map((s) => ({
        index: s.index,
        tools: s.tools,
        finishReason: (s.finishReason as "tool-calls" | "stop" | "length") ?? "stop",
        promptTokens: s.inputTokens,
        completionTokens: s.outputTokens,
        durationMs: s.durationMs ?? 0,
      })),
    })),
    milestones: run.milestones.map((m) => ({
      id: m.id,
      name: m.name,
      turnRange: m.turnRange,
      criteria: m.note ?? "",
      source: "judge" as const,
      implementation: "",
      achieved: m.achieved,
      note: m.note,
    })),
    health: run.health.map((h) => ({
      id: h.id,
      value: h.value,
      level: h.level,
      note: h.note,
    })),
    costByPhase: run.costByPhase,
    findings: run.findings,
  };
}

// ============================================================================
// Main export: dispatches based on eval status
// ============================================================================

interface RunViewProps {
  taskId: string;
  allowJudge?: boolean;
}

function RunEvaluationView({
  taskId,
  allowJudge = true,
  query,
}: RunViewProps & { query: ReturnType<typeof useAdminTaskRunEval> }) {
  const { data: eval_, isLoading, isError, refetch } = query;

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-10">
        <Loader2 className="text-muted-foreground size-5 animate-spin" />
      </div>
    );
  }

  if (isError) return <RunLoadError onRetry={() => void refetch()} />;

  // No eval row exists yet — show empty state with basic task stats if we can
  if (!eval_) {
    return <EmptyState taskId={taskId} allowJudge={allowJudge} />;
  }

  if (eval_.status === "pending") {
    return <PendingState />;
  }

  if (eval_.status === "error") {
    return <ErrorState taskId={taskId} message={eval_.errorMessage} allowJudge={allowJudge} />;
  }

  return <CompletedReview run={eval_} allowJudge={allowJudge && eval_.taskStatus !== "active"} />;
}

function RunLoadError({ onRetry }: { onRetry: () => void }) {
  const { t } = useTranslation("evaluation");
  return (
    <div className="space-y-3 py-8">
      <p role="alert" className="text-destructive text-sm">
        {t("page.loadError")}
      </p>
      <Button variant="outline" onClick={onRetry}>
        {t("run.error.retry")}
      </Button>
    </div>
  );
}

export function RunView(props: RunViewProps) {
  const query = useAdminTaskRunEval(props.taskId);
  return (
    <div className="space-y-5">
      <TaskEvidencePanel
        taskId={props.taskId}
        review={query.data?.status === "done" ? (query.data.evidenceReview ?? null) : null}
        loading={query.isLoading || query.isError || query.data?.status === "pending"}
      />
      <RunEvaluationView {...props} query={query} />
    </div>
  );
}

function CompletedReview({ run, allowJudge }: { run: TaskRunEvalDetail; allowJudge: boolean }) {
  const { t } = useTranslation("evaluation");
  const canManage = useAdminAction("evaluations.run");
  const trigger = useRequestTaskRunJudge();
  return (
    <div className="space-y-4">
      <SaveButton
        variant="outline"
        size="sm"
        icon={RefreshCw}
        label={t("run.reeval")}
        pending={trigger.isPending}
        disabled={!canManage || !allowJudge}
        onClick={() => trigger.mutate(run.taskId)}
      />
      {trigger.isError && (
        <p role="alert" className="text-destructive text-sm">
          {t("page.loadError")}
        </p>
      )}
      <details>
        <summary className="text-muted-foreground cursor-pointer text-sm">{t("evidence.fullAnalysis")}</summary>
        <div className="mt-4">
          <RunResult run={run} allowJudge={allowJudge} />
        </div>
      </details>
    </div>
  );
}
