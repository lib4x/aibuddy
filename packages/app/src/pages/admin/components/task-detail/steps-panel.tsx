import { Fragment, useState } from "react";
import { ChevronDown, ChevronRight, Loader2 } from "lucide-react";
import { useTranslation } from "react-i18next";

import { cn } from "@/lib/utils";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { AdminTaskStep } from "@/contracts/admin.contract";

import { formatDuration, formatTokens } from "../task-format";

/** Column count of the outer (turn) table — kept in one place so the expanded row's
 *  `colSpan` (which hosts the inner step table) stays in sync with the header. */
const TURN_COLS = 11;

/** Color the step's finish-reason text label. Green = a clean terminal completion — both
 *  the formal `complete`-tool delivery and a plain text end are completions, just by
 *  different means (icon + label tell them apart). Blue = went to tools, amber = hit
 *  length, rose = error/filtered, muted = other. `complete` is synthetic (see finishKind). */
function finishColor(reason: string | null): string {
  switch (reason) {
    case "stop":
    case "complete":
      return "text-emerald-600 dark:text-emerald-400";
    case "tool-calls":
      return "text-blue-600 dark:text-blue-400";
    case "length":
      return "text-amber-600 dark:text-amber-400";
    case "error":
    case "content-filter":
      return "text-rose-600 dark:text-rose-400";
    default:
      return "text-muted-foreground";
  }
}

/** The step's finish reason, refined: a `tool-calls` step that invoked `complete`
 *  is the task's delivery step — surface it as the synthetic `complete` kind so it
 *  reads as an end, not another mid-loop tool round. */
function finishKind(step: AdminTaskStep): string | null {
  if (step.finishReason === "tool-calls" && step.toolNames.includes("complete")) return "complete";
  return step.finishReason;
}

/** One turn = the steps of a single assistant message (shared `messageId`). Legacy rows
 *  without a messageId collapse into one group (null === null), degrading to a flat list. */
interface Turn {
  key: string;
  index: number;
  steps: AdminTaskStep[];
}

function groupByTurn(rows: AdminTaskStep[]): Turn[] {
  const turns: Turn[] = [];
  rows.forEach((s, i) => {
    const prev = i > 0 ? rows[i - 1] : null;
    if (prev == null || prev.messageId !== s.messageId) {
      turns.push({ key: s.messageId ?? `legacy-${i}`, index: turns.length + 1, steps: [] });
    }
    turns[turns.length - 1].steps.push(s);
  });
  return turns;
}

const sum = (rows: AdminTaskStep[], pick: (s: AdminTaskStep) => number) => rows.reduce((a, s) => a + pick(s), 0);

/** Turn-level rollup for the outer row. Peak input = the turn's high-water context; the
 *  rest sum across steps (each step is a separately-billed call, so summed totals are the
 *  real turn cost). Outcome = the terminal step's finish kind. */
function rollup(steps: AdminTaskStep[]) {
  const last = steps[steps.length - 1];
  const hasDuration = steps.some((s) => s.durationMs != null);
  return {
    outcome: finishKind(last),
    outcomeFallback: last.finishReason,
    peakInput: steps.reduce((m, s) => Math.max(m, s.inputTokens), 0),
    output: sum(steps, (s) => s.outputTokens),
    total: sum(steps, (s) => s.totalTokens),
    cacheRead: sum(steps, (s) => s.cacheReadTokens),
    cacheWrite: sum(steps, (s) => s.cacheCreationTokens),
    saved: sum(steps, (s) => s.compactionSavedTokens),
    toolNames: [...new Set(steps.flatMap((s) => s.toolNames))],
    toolCallCount: sum(steps, (s) => s.toolCallCount),
    durationMs: hasDuration ? sum(steps, (s) => s.durationMs ?? 0) : null,
    startedAt: steps[0].startedAt,
  };
}

// ── Shared cells (used by both the turn row and the step row) ──────────────────

function FinishBadge({ kind, fallback }: { kind: string | null; fallback: string | null }) {
  const { t } = useTranslation("admin");
  return (
    <span className={cn("text-xs", finishColor(kind))}>
      {kind ? t(`tasks.detail.steps.finish.${kind}`, { defaultValue: fallback ?? "—" }) : "—"}
    </span>
  );
}

function CacheCell({ read, write }: { read: number; write: number }) {
  const { t } = useTranslation("admin");
  if (!read && !write) return <span className="text-muted-foreground">—</span>;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span>
          {formatTokens(read)}
          <span className="text-muted-foreground/60"> / {formatTokens(write)}</span>
        </span>
      </TooltipTrigger>
      <TooltipContent>{t("tasks.detail.steps.cacheHint")}</TooltipContent>
    </Tooltip>
  );
}

function SavedCell({ saved }: { saved: number }) {
  if (saved <= 0) return <span className="text-muted-foreground">—</span>;
  return <span className="text-violet-600 dark:text-violet-400">−{formatTokens(saved)}</span>;
}

function ToolList({ names, count }: { names: string[]; count: number }) {
  if (count === 0 && names.length === 0) return <span className="text-muted-foreground">—</span>;
  const shown = names.slice(0, 2).join(", ");
  const extra = names.length - 2;
  const label = extra > 0 ? `${shown} +${extra}` : shown || String(count);
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="truncate">{label}</span>
      </TooltipTrigger>
      <TooltipContent className="max-w-xs break-words">{names.join(", ") || count}</TooltipContent>
    </Tooltip>
  );
}

/** Estimator calibration err% — derived on read from the two raw columns, not stored. */
function estErrPct(step: AdminTaskStep): number | null {
  if (step.predictedInputTokens == null || step.inputTokens <= 0) return null;
  return Math.round(((step.predictedInputTokens - step.inputTokens) / step.inputTokens) * 1000) / 10;
}

// ── Inner step table (rendered inside an expanded turn row) ────────────────────

function StepRow({ step }: { step: AdminTaskStep }) {
  const errPct = estErrPct(step);
  const outlier = errPct != null && Math.abs(errPct) > 25;
  return (
    <TableRow>
      <TableCell className="text-muted-foreground tabular-nums">{step.stepIndex + 1}</TableCell>
      <TableCell>
        <FinishBadge kind={finishKind(step)} fallback={step.finishReason} />
      </TableCell>
      <TableCell className="text-right text-xs tabular-nums">{formatTokens(step.inputTokens)}</TableCell>
      <TableCell className="text-right text-xs tabular-nums">{formatTokens(step.outputTokens)}</TableCell>
      <TableCell className="text-right text-xs font-medium tabular-nums">{formatTokens(step.totalTokens)}</TableCell>
      <TableCell className="text-muted-foreground text-right text-xs tabular-nums">
        <CacheCell read={step.cacheReadTokens} write={step.cacheCreationTokens} />
      </TableCell>
      <TableCell className="text-right text-xs tabular-nums">
        <SavedCell saved={step.compactionSavedTokens} />
      </TableCell>
      <TableCell className="max-w-[10rem] text-xs">
        <ToolList names={step.toolNames} count={step.toolCallCount} />
      </TableCell>
      <TableCell className="text-right text-xs tabular-nums">
        {step.predictedInputTokens != null ? (
          <span className="inline-flex items-baseline gap-1.5">
            <span className="text-muted-foreground">{formatTokens(step.predictedInputTokens)}</span>
            {errPct != null && (
              <span className={outlier ? "text-rose-500" : "text-muted-foreground/60"}>
                {errPct > 0 ? "+" : ""}
                {errPct}%
              </span>
            )}
          </span>
        ) : (
          <span className="text-muted-foreground">—</span>
        )}
      </TableCell>
      <TableCell className="text-muted-foreground text-right text-xs tabular-nums">
        {step.durationMs != null ? formatDuration(0, step.durationMs) : "—"}
      </TableCell>
    </TableRow>
  );
}

function StepTable({ steps }: { steps: AdminTaskStep[] }) {
  const { t } = useTranslation("admin");
  return (
    <div className="border-border/60 bg-card overflow-hidden rounded-md border">
      <Table>
        <TableHeader className="bg-muted/40">
          <TableRow>
            <TableHead className="w-12">{t("tasks.detail.steps.col.step")}</TableHead>
            <TableHead>{t("tasks.detail.steps.col.finish")}</TableHead>
            <TableHead className="text-right">{t("tasks.detail.tiles.input")}</TableHead>
            <TableHead className="text-right">{t("tasks.detail.tiles.output")}</TableHead>
            <TableHead className="text-right">{t("tasks.detail.tiles.total")}</TableHead>
            <TableHead className="text-right">{t("tasks.detail.steps.col.cache")}</TableHead>
            <TableHead className="text-right">{t("tasks.detail.steps.col.saved")}</TableHead>
            <TableHead>{t("tasks.detail.steps.col.tools")}</TableHead>
            <TableHead className="text-right">{t("tasks.detail.steps.col.estErr")}</TableHead>
            <TableHead className="text-right">{t("tasks.detail.steps.col.duration")}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {steps.map((s) => (
            <StepRow key={s.stepIndex} step={s} />
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

// ── Outer turn table ───────────────────────────────────────────────────────────

function TurnRow({
  turn,
  open,
  onToggle,
  timeFmt,
}: {
  turn: Turn;
  open: boolean;
  onToggle: () => void;
  timeFmt: Intl.DateTimeFormat;
}) {
  const r = rollup(turn.steps);
  const Chevron = open ? ChevronDown : ChevronRight;
  return (
    <TableRow className="bg-muted/40 hover:bg-muted/60 cursor-pointer" onClick={onToggle} aria-expanded={open}>
      <TableCell className="tabular-nums">
        <span className="flex items-center gap-1 font-medium">
          <Chevron className="text-muted-foreground size-3.5 shrink-0" />
          {turn.index}
        </span>
      </TableCell>
      <TableCell>
        <FinishBadge kind={r.outcome} fallback={r.outcomeFallback} />
      </TableCell>
      <TableCell className="text-muted-foreground text-right text-xs tabular-nums">{turn.steps.length}</TableCell>
      <TableCell className="text-right text-xs tabular-nums">{formatTokens(r.peakInput)}</TableCell>
      <TableCell className="text-right text-xs tabular-nums">{formatTokens(r.output)}</TableCell>
      <TableCell className="text-right text-xs font-medium tabular-nums">{formatTokens(r.total)}</TableCell>
      <TableCell className="text-muted-foreground text-right text-xs tabular-nums">
        <CacheCell read={r.cacheRead} write={r.cacheWrite} />
      </TableCell>
      <TableCell className="text-right text-xs tabular-nums">
        <SavedCell saved={r.saved} />
      </TableCell>
      <TableCell className="max-w-[10rem] text-xs">
        <ToolList names={r.toolNames} count={r.toolCallCount} />
      </TableCell>
      <TableCell className="text-muted-foreground text-right text-xs tabular-nums">
        {r.durationMs != null ? formatDuration(0, r.durationMs) : "—"}
      </TableCell>
      <TableCell className="text-muted-foreground text-right text-xs tabular-nums">
        {r.startedAt != null ? timeFmt.format(r.startedAt) : "—"}
      </TableCell>
    </TableRow>
  );
}

export function StepsPanel({ steps, loading }: { steps: AdminTaskStep[] | undefined; loading: boolean }) {
  const { t, i18n } = useTranslation("admin");
  const timeFmt = new Intl.DateTimeFormat(i18n.language, { hour: "2-digit", minute: "2-digit" });
  // null = untouched → default (single-turn open, else all collapsed); a Set once the user acts.
  const [expandedKeys, setExpandedKeys] = useState<Set<string> | null>(null);

  if (loading) {
    return (
      <div className="flex justify-center py-8">
        <Loader2 className="text-muted-foreground size-5 animate-spin" />
      </div>
    );
  }

  const rows = steps ?? [];
  if (rows.length === 0) {
    return <p className="text-muted-foreground py-8 text-center text-sm">{t("tasks.detail.steps.empty")}</p>;
  }

  const turns = groupByTurn(rows);
  const totalDuration = sum(rows, (s) => s.durationMs ?? 0);

  // One turn (or legacy rows with no messageId) → nothing to group: show the flat step
  // table directly, no redundant turn wrapper. Grouping earns its keep only across turns.
  if (turns.length === 1) {
    return (
      <div className="space-y-3">
        <p className="text-muted-foreground text-xs">
          {t("tasks.detail.steps.summaryFlat", { steps: rows.length, duration: formatDuration(0, totalDuration) })}
        </p>
        <StepTable steps={rows} />
      </div>
    );
  }

  const expanded = expandedKeys ?? new Set<string>();
  const allOpen = turns.every((x) => expanded.has(x.key));
  const toggle = (key: string) => {
    const next = new Set(expanded);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    setExpandedKeys(next);
  };
  const toggleAll = () => setExpandedKeys(allOpen ? new Set() : new Set(turns.map((x) => x.key)));

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-muted-foreground text-xs">
          {t("tasks.detail.steps.summary", {
            turns: turns.length,
            steps: rows.length,
            duration: formatDuration(0, totalDuration),
          })}
        </p>
        <button
          type="button"
          onClick={toggleAll}
          className="text-muted-foreground hover:text-foreground shrink-0 cursor-pointer text-xs"
        >
          {t(allOpen ? "tasks.detail.steps.collapseAll" : "tasks.detail.steps.expandAll")}
        </button>
      </div>
      <div className="border-border overflow-hidden rounded-lg border">
        <Table>
          <TableHeader className="bg-muted/40">
            <TableRow>
              <TableHead className="w-16">{t("tasks.detail.steps.turnCol.turn")}</TableHead>
              <TableHead>{t("tasks.detail.steps.turnCol.outcome")}</TableHead>
              <TableHead className="text-right">{t("tasks.detail.steps.turnCol.steps")}</TableHead>
              <TableHead className="text-right">{t("tasks.detail.steps.turnCol.peakInput")}</TableHead>
              <TableHead className="text-right">{t("tasks.detail.tiles.output")}</TableHead>
              <TableHead className="text-right">{t("tasks.detail.tiles.total")}</TableHead>
              <TableHead className="text-right">{t("tasks.detail.steps.col.cache")}</TableHead>
              <TableHead className="text-right">{t("tasks.detail.steps.col.saved")}</TableHead>
              <TableHead>{t("tasks.detail.steps.col.tools")}</TableHead>
              <TableHead className="text-right">{t("tasks.detail.steps.col.duration")}</TableHead>
              <TableHead className="text-right">{t("tasks.detail.steps.turnCol.started")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {turns.map((turn) => {
              const open = expanded.has(turn.key);
              return (
                <Fragment key={turn.key}>
                  <TurnRow turn={turn} open={open} onToggle={() => toggle(turn.key)} timeFmt={timeFmt} />
                  {open && (
                    <TableRow className="hover:bg-transparent">
                      <TableCell colSpan={TURN_COLS} className="bg-muted/20 p-0">
                        <div className="px-3 py-2">
                          <StepTable steps={turn.steps} />
                        </div>
                      </TableCell>
                    </TableRow>
                  )}
                </Fragment>
              );
            })}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}
