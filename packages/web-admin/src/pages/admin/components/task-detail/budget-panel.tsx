import { useEffect, useState, type ReactNode } from "react";
import { Gauge, Pause, Play } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Button } from "@aibuddy/app/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@aibuddy/app/components/ui/card";
import { Tooltip, TooltipContent, TooltipTrigger } from "@aibuddy/app/components/ui/tooltip";
import { cn } from "@aibuddy/app/lib/utils";
import type { AdminTaskDetail, AdminTaskStep } from "@aibuddy/web-admin/contracts/admin.contract";

import { formatTokens } from "../task-format";

/** ms between frames while the replay plays — slow enough to read each step's fill,
 *  fast enough that a long task doesn't crawl. Users can scrub to move faster. */
const FRAME_MS = 650;

/**
 * Step-replay cursor. Defaults to the latest step (`null` cursor) so the panel reads
 * as "current state" at rest; once the user plays or scrubs it tracks an explicit
 * index. Playing auto-advances one step per frame and stops at the end.
 */
function useStepPlayback(length: number) {
  const [raw, setRaw] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const cursor = raw == null ? Math.max(0, length - 1) : Math.min(raw, length - 1);
  const atEnd = cursor >= length - 1;

  useEffect(() => {
    if (!playing) return;
    if (atEnd) {
      setPlaying(false);
      return;
    }
    const id = setTimeout(() => setRaw(cursor + 1), FRAME_MS);
    return () => clearTimeout(id);
  }, [playing, cursor, atEnd]);

  return {
    cursor,
    playing,
    toggle: () => {
      if (playing) {
        setPlaying(false);
      } else {
        if (atEnd) setRaw(0); // restart from the beginning when replaying from the end
        setPlaying(true);
      }
    },
  };
}

/**
 * Context-budget panel — the compaction threshold rendered against real usage so an
 * operator can tell at a glance whether a task is on a healthy path, and *replay* the
 * whole run: press play to watch input climb toward the compaction line and drop back
 * each time compaction fires (the sawtooth), step by step.
 *
 * Everything is shown in **model-input space** (the axis `step.inputTokens`, the steps
 * table, and the token-trend chart all use): the full prompt the provider counted, incl.
 * system + tool definitions. The engine now budgets in **window space** (`ignoreOverhead`:
 * `wEff = contextWindow − outputReserve`, overhead NOT subtracted — it is already folded into
 * the measured anchor the gate compares against). So `trigger` / `stop` are ALREADY in input
 * space and are plotted as-is — no overhead is added back (doing so would push the line one
 * overhead above where compaction actually fires). Overhead is drawn only as the fixed floor the
 * conversation sits on top of. The gauge fill is the cursor step's input; its color is a gradient
 * — solid green below the target line, ramping green→amber across the [target, compaction]
 * operating band, then amber→red from the compaction line out to the input ceiling
 * (`contextWindow − outputReserve = wEff`), where input has eaten the entire usable window and
 * left nothing for the response (a real overflow).
 *
 * The output reserve is carved *out of* the window, not tacked on after it: the input-fillable
 * region ends at the ceiling and the reserve is the fixed tail between that ceiling and the 1M
 * mark, so it reads as "held back before the window is full", not "filled last".
 */
export function BudgetPanel({ task, steps }: { task: AdminTaskDetail; steps: AdminTaskStep[] | undefined }) {
  const { t } = useTranslation("admin");
  const b = task.budget;

  const rows = steps ?? [];
  const { cursor, playing, toggle } = useStepPlayback(rows.length);

  if (!b) {
    return <p className="text-muted-foreground text-xs">{t("tasks.detail.budget.none")}</p>;
  }

  const overhead = b.instructionsTokens + b.toolsTokens;
  // The window is not all input-fillable: a tail is held back for the model's response.
  // Window space: `wEff = contextWindow − outputReserve` (overhead is NOT part of the reserve —
  // it lives inside the fillable region as the floor), so reserve = window − wEff.
  const outputReserve = Math.max(0, b.contextWindow - b.wEff);
  // The reserve is carved out of the window, so the highest input can legitimately reach is the
  // window minus that tail (= wEff) — past here there is no room left to generate a response.
  const inputCeiling = b.contextWindow - outputReserve;
  // `trigger` / `stop` are already in input (full-prompt) space under the window-space budget —
  // plotted directly, no overhead added back.
  const compactionLine = b.trigger;
  const stopLine = b.stop;

  const current = rows[cursor];
  const curInput = current?.inputTokens ?? 0;
  const curOutput = current?.outputTokens ?? 0;
  const curSaved = current?.compactionSavedTokens ?? 0;
  // Running peak up to the cursor — during replay it grows with the playhead.
  const peakInput = rows.slice(0, cursor + 1).reduce((m, s) => Math.max(m, s.inputTokens), 0);
  const compactions = rows.filter((s) => s.compactionSavedTokens > 0);
  const savedTotal = compactions.reduce((s, x) => s + x.compactionSavedTokens, 0);
  const canReplay = rows.length > 1;

  const clampPct = (n: number) => Math.min(100, Math.max(0, n));
  const pct = (n: number) => `${clampPct((n / b.contextWindow) * 100)}%`;

  // The input fill is painted in the bar's absolute token-coordinates so a given color always sits
  // at the same token count. Solid green below the target line (freshly compacted — safest), a
  // green→amber ramp across the [target, compaction] operating band, then amber→red from the
  // compaction line out to the input ceiling (contextWindow − outputReserve). The fill spans only
  // the input-fillable region [overhead, inputCeiling] — it stops short of the reserve tail rather
  // than running under it — and we clip its right side to the cursor step's input rather than
  // resizing it, so colors stay put as the fill grows/shrinks (only the clip edge animates).
  const inputSpan = Math.max(1, inputCeiling - overhead);
  const targetStopPct = clampPct(((stopLine - overhead) / inputSpan) * 100);
  const compactionStopPct = clampPct(((compactionLine - overhead) / inputSpan) * 100);
  const fillClipRightPct = clampPct(((inputCeiling - curInput) / inputSpan) * 100);
  const fillGradient =
    `linear-gradient(to right, var(--color-emerald-500) 0%, var(--color-emerald-500) ${targetStopPct}%, ` +
    `var(--color-amber-500) ${compactionStopPct}%, var(--color-rose-500) 100%)`;

  // Discrete zone still drives the numeric readout's text color (a gradient can't tint text).
  const zone = curInput >= inputCeiling ? "over" : curInput >= compactionLine ? "warn" : "safe";
  const zoneText =
    zone === "over"
      ? "text-rose-600 dark:text-rose-400"
      : zone === "warn"
        ? "text-amber-600 dark:text-amber-400"
        : "text-emerald-600 dark:text-emerald-400";

  return (
    <Card>
      <CardHeader>
        <div className="flex items-start justify-between gap-2">
          <div className="space-y-1.5">
            <CardTitle className="flex items-center gap-2 text-base">
              <Gauge className="text-muted-foreground size-4" />
              {t("tasks.detail.budget.title")}
            </CardTitle>
            <CardDescription>{t("tasks.detail.budget.subtitle")}</CardDescription>
          </div>
          {canReplay && (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  onClick={toggle}
                  className="text-muted-foreground -mt-1 -mr-1 shrink-0"
                  aria-label={t(playing ? "tasks.detail.budget.pause" : "tasks.detail.budget.play")}
                >
                  {playing ? <Pause /> : <Play />}
                </Button>
              </TooltipTrigger>
              <TooltipContent>{t(playing ? "tasks.detail.budget.pause" : "tasks.detail.budget.play")}</TooltipContent>
            </Tooltip>
          )}
        </div>
      </CardHeader>
      <CardContent className="space-y-5">
        {/* Gauge: cursor-step input fill vs context window, with compaction + stop markers. */}
        <div>
          <div className="mb-1.5 flex items-baseline justify-between text-xs">
            <span className="flex items-baseline gap-2">
              {canReplay && (
                <span className="bg-muted text-muted-foreground rounded-full px-2 py-0.5 tabular-nums">
                  {t("tasks.detail.budget.step", { k: cursor + 1, n: rows.length })}
                </span>
              )}
              <span className={cn("font-medium tabular-nums", zoneText)}>
                {t("tasks.detail.budget.latest", { tokens: formatTokens(curInput) })}
              </span>
              <span className="text-usage-output tabular-nums">
                {t("tasks.detail.budget.latestOutput", { tokens: formatTokens(curOutput) })}
              </span>
              {curSaved > 0 && (
                <span className="rounded-full bg-violet-500/15 px-2 py-0.5 text-violet-600 tabular-nums dark:text-violet-400">
                  {t("tasks.detail.budget.compactedNow", { tokens: formatTokens(curSaved) })}
                </span>
              )}
            </span>
            <span className="bg-muted text-muted-foreground rounded-full px-2 py-0.5 tabular-nums">
              {formatTokens(b.contextWindow)}
            </span>
          </div>
          <div className="bg-muted relative h-3 w-full overflow-hidden rounded-full">
            {/* output-reserve tail (right) — window space carved out before the window fills and
                held back for the response, never input-fillable. Drawn first so the response fill
                (curOutput) can paint over it, showing the reserve being spent for its purpose. */}
            <div
              className="border-border bg-foreground/5 absolute inset-y-0 right-0 border-l"
              style={{ width: pct(outputReserve) }}
            />
            {/* fixed-overhead floor (system instructions + tool defs) — always consumed. Opaque
                segment, NOT an overlay, so the variable input beside it can't paint over it. */}
            <div
              className="border-background/70 bg-muted-foreground/40 absolute inset-y-0 left-0 border-r"
              style={{ width: pct(overhead) }}
            />
            {/* variable input — the conversation on top of the fixed floor. Spans the input-fillable
                region [overhead, inputCeiling] (stopping at the reserve tail) with the fixed
                green→amber→red gradient, then clips its right edge to the cursor step's input. Clip
                animates on replay to show the fill climb and the compaction drop, while every token
                position keeps its gradient color. */}
            <div
              className="absolute inset-y-0 transition-all duration-500 ease-out"
              style={{
                left: pct(overhead),
                right: pct(outputReserve),
                backgroundImage: fillGradient,
                clipPath: `inset(0 ${fillClipRightPct}% 0 0)`,
              }}
            />
            {/* cursor-step output — this turn's generation, stacked past the input (it becomes next
                turn's input); blue per the usage palette */}
            <div
              className="bg-usage-output absolute inset-y-0 transition-all duration-500 ease-out"
              style={{ left: pct(curInput), width: pct(curOutput) }}
            />
            {/* target line — the hysteresis floor compaction pulls context back down to. It sits
                inside the green band, so a deeper emerald keeps it legible over the green fill. */}
            <Marker leftPct={pct(stopLine)} className="bg-emerald-700" />
            {/* compaction line — where compaction fires. A routine, healthy event (not danger — red
                is reserved for overflow), so it's a threshold tick in a deeper amber that stays
                legible over the amber-500 gradient beneath (symmetric with the emerald-700 target). */}
            <Marker leftPct={pct(compactionLine)} className="bg-amber-700" />
          </div>

          {/* Legend doubles as the readout: each marker carries its own token value inline, so the
              gauge's key and the task-level facts are one row instead of a legend + a duplicate grid.
              The two hints that aren't shown anywhere else (compaction threshold, overhead breakdown)
              ride along on their matching markers. */}
          <div className="text-muted-foreground text-2xs mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
            <Legend
              className="bg-muted-foreground/40"
              label={t("tasks.detail.budget.markOverhead")}
              value={formatTokens(overhead)}
              hint={
                <span className="block space-y-0.5 text-center">
                  <span className="block">{t("tasks.detail.budget.overheadHint")}</span>
                  <span className="block whitespace-nowrap">
                    {t("tasks.detail.budget.overheadHintDetail", {
                      system: formatTokens(b.instructionsTokens),
                      tools: formatTokens(b.toolsTokens),
                    })}
                  </span>
                </span>
              }
            />
            <Legend className="bg-emerald-700" label={t("tasks.detail.watermark.low")} value={formatTokens(stopLine)} />
            <Legend
              className="bg-amber-700"
              label={t("tasks.detail.watermark.high")}
              value={formatTokens(compactionLine)}
              hint={<span className="block text-center text-balance">{t("tasks.detail.budget.compactAtHint")}</span>}
            />
            <Legend
              className="bg-foreground/10"
              label={t("tasks.detail.budget.markReserve")}
              value={formatTokens(outputReserve)}
            />
            <Legend
              label={t("tasks.detail.budget.compactions")}
              value={
                compactions.length > 0
                  ? t("tasks.detail.budget.compactionsValue", {
                      count: compactions.length,
                      saved: formatTokens(savedTotal),
                    })
                  : "—"
              }
            />
            {peakInput > curInput && (
              <span className="bg-muted ml-auto rounded-full px-2 py-0.5 tabular-nums">
                {t("tasks.detail.budget.peak", { tokens: formatTokens(peakInput) })}
              </span>
            )}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

function Marker({ leftPct, className }: { leftPct: string; className: string }) {
  return <div className={cn("absolute inset-y-0 w-0.5", className)} style={{ left: leftPct }} />;
}

/** One gauge marker key, doubling as its numeric readout: color tick + label + inline token value,
 *  with an optional hint tooltip on the label (dotted underline) for the facts that need explaining. */
function Legend({
  className,
  label,
  value,
  hint,
}: {
  className?: string;
  label: string;
  value?: string;
  hint?: ReactNode;
}) {
  const labelEl = (
    <span className={cn(hint && "decoration-muted-foreground/40 underline decoration-dotted underline-offset-2")}>
      {label}
    </span>
  );
  return (
    <span className="flex items-center gap-1">
      {className && <span className={cn("inline-block h-2 w-0.5", className)} />}
      {hint ? (
        <Tooltip>
          <TooltipTrigger asChild>{labelEl}</TooltipTrigger>
          <TooltipContent className="max-w-sm">{hint}</TooltipContent>
        </Tooltip>
      ) : (
        labelEl
      )}
      {value && <span className="text-foreground font-medium tabular-nums">{value}</span>}
    </span>
  );
}
