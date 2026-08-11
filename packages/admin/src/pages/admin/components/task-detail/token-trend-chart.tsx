import { useTranslation } from "react-i18next";
import { Area, AreaChart, CartesianGrid, ReferenceLine, XAxis, YAxis } from "recharts";

import type { TaskBudgetSnapshot } from "@aibuddy/common";

import { cn } from "@aibuddy/app/lib/utils";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@aibuddy/app/components/ui/card";
import {
  ChartContainer,
  ChartLegend,
  ChartLegendContent,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@aibuddy/app/components/ui/chart";
import type { AdminTaskStep } from "@aibuddy/web-admin/contracts/admin.contract";

import { formatDuration, formatTokens } from "../task-format";

/** Anthropic prompt-cache TTL — an idle gap wider than this cools the cache, so the
 *  next step re-pays cacheWrite instead of the cheap cacheRead. Also the fallback
 *  turn-boundary signal when `messageId` is missing (legacy rows). */
const CACHE_TTL_MS = 5 * 60_000;

/** Minimum x-axis slots the plot reserves. Below this the real steps left-anchor and each
 *  takes 1/MIN_SLOTS of the width (right side left empty), so a 1–few step task renders
 *  compact on the left instead of a lone point stretched across the full width. */
const MIN_SLOTS = 20;

/** One row on the chart: either a real step or a folded idle-gap separator. Gap rows
 *  carry null series values so the area breaks (not drawn across the wait). */
interface ChartRow {
  key: string;
  /** X-axis category. Distinct per step/gap — except a compaction step's landing row,
   *  which reuses its step's `x` so both map to the same band center; the input line then
   *  falls *vertically* (same x) from the pre-compaction peak to the billed size. */
  x: string;
  isGap: boolean;
  /** The second point of a compaction step: same `x`, `input` = billed. Carried only so
   *  the input line drops straight down; excluded from ticks and neighbor/isolation logic. */
  isLanding: boolean;
  step: number | null;
  tick: string;
  t: number | null;
  durMs: number | null;
  /** Idle wall-clock into this row — set on gap rows and on the first step of a turn. */
  gapMs: number | null;
  cacheCold: boolean;
  /** Step row with no adjacent step (both neighbors are gaps/edges) — e.g. a
   *  single-step turn. A line can't connect through it, so it's drawn as a dot. */
  isolated: boolean;
  /** The plotted input height. On a step row it's the would-be size *before* compaction
   *  (billed + saved), so the line rises to the peak the context actually reached; the
   *  landing row repeats the same `x` at `billed`, producing the vertical fall. Equals
   *  `billed` when no compaction fired. */
  input: number | null;
  /** Actually-billed input for this step (post-compaction). Bottom of the drop. */
  billed: number | null;
  /** Tokens shaved by compaction at this step (0 when none). */
  saved: number | null;
  cacheRead: number | null;
  cacheWrite: number | null;
  output: number | null;
}

/** Recharts dot renderer — draws a marker only for an isolated point. Connected points
 *  render no dot (the line/area carries them); an isolated point would otherwise be
 *  invisible (nothing to draw a segment to). */
function TrendDot({ cx, cy, color, payload }: { cx?: number; cy?: number; color?: string; payload?: ChartRow }) {
  if (cx == null || cy == null || !payload?.isolated) return null;
  return <circle cx={cx} cy={cy} r={2.5} fill={color} />;
}

/** Per-step token trend. Areas are overlaid (not stacked) because `cacheRead` is a
 *  subset of `input` — the gap between them is the freshly-processed (uncached) prompt
 *  that step paid for. The x axis is turn-segmented: steps are evenly spaced, and the
 *  idle gap between turns (`messageId` boundary) is folded to a fixed-width separator
 *  labeled with its real duration — so one long wait can't stretch the timeline into a
 *  flat line, yet its length stays legible. */
export function TokenTrendChart({
  steps,
  loading,
  budget,
}: {
  steps: AdminTaskStep[] | undefined;
  loading: boolean;
  budget: TaskBudgetSnapshot | null;
}) {
  const { t, i18n } = useTranslation("admin");
  const timeFmt = new Intl.DateTimeFormat(i18n.language, { hour: "2-digit", minute: "2-digit" });

  const chartConfig = {
    input: { label: t("tasks.detail.chart.input"), color: "var(--color-usage-input)" },
    cacheRead: { label: t("tasks.detail.chart.cacheRead"), color: "var(--color-usage-cache-read)" },
    cacheWrite: { label: t("tasks.detail.chart.cacheWrite"), color: "var(--color-usage-cache-write)" },
    output: { label: t("tasks.detail.chart.output"), color: "var(--color-usage-output)" },
  } satisfies ChartConfig;

  // Skip only when there's no telemetry at all; a single step still renders (as a dot).
  if (!loading && (!steps || steps.length === 0)) return null;

  const rows = steps ?? [];
  const display: ChartRow[] = [];
  let stepNo = 0;
  rows.forEach((s, i) => {
    const prev = i > 0 ? rows[i - 1] : null;
    // Idle since the previous step *finished* — the wall-clock the agent (and cache)
    // sat waiting. A long tool/subagent run stays inside the prev step's durationMs,
    // so this only grows at real waits.
    const gapStart = prev?.startedAt != null ? prev.startedAt + (prev.durationMs ?? 0) : null;
    const gapMs = s.startedAt != null && gapStart != null ? s.startedAt - gapStart : null;
    const cacheCold = gapMs != null && gapMs > CACHE_TTL_MS;
    // Turn boundary = new assistant message; fall back to a TTL-sized idle when
    // messageId is unavailable (legacy rows).
    const newTurn =
      prev != null && (s.messageId != null && prev.messageId != null ? s.messageId !== prev.messageId : cacheCold);

    if (newTurn) {
      display.push({
        key: `gap-${i}`,
        x: `gap-${i}`,
        isGap: true,
        isLanding: false,
        step: null,
        tick: "",
        t: null,
        durMs: null,
        gapMs,
        cacheCold,
        isolated: false,
        input: null,
        billed: null,
        saved: null,
        cacheRead: null,
        cacheWrite: null,
        output: null,
      });
    }
    stepNo += 1;
    const stepX = `step-${i}`;
    const billed = s.inputTokens;
    // Peak = pre-compaction size when a reduce fired (`compactedTokens` set): the pre-call
    // estimate `predictedTokens` (the reduce start). No compaction → billed (no drop); legacy
    // pre-0022 rows fall back to the billed + saved reconstruction.
    const peak =
      s.compactedTokens != null ? (s.predictedTokens ?? s.inputTokens) : s.inputTokens + s.compactionSavedTokens;
    display.push({
      key: stepX,
      x: stepX,
      isGap: false,
      isLanding: false,
      step: stepNo,
      tick: `#${stepNo}`,
      t: s.startedAt,
      durMs: s.durationMs,
      // Only the first step of a turn carries the idle gap; mid-turn intervals are
      // sub-second noise not worth surfacing.
      gapMs: newTurn ? gapMs : null,
      cacheCold: newTurn ? cacheCold : false,
      isolated: false,
      // Plot the pre-compaction height so the input line rises to the peak the context
      // actually reached; the landing row below drops it straight back to `billed`.
      input: peak,
      billed,
      saved: s.compactionSavedTokens,
      cacheRead: s.cacheReadTokens,
      cacheWrite: s.cacheCreationTokens,
      output: s.outputTokens,
    });
    // Compaction fired → repeat this step's x at the billed height so the input line falls
    // vertically from peak to billed. Overlay series clone the step's values (same x, same
    // height) so cacheRead/cacheWrite/output stay continuous across the doubled point.
    if (peak > billed) {
      display.push({
        key: `${stepX}-land`,
        x: stepX,
        isGap: false,
        isLanding: true,
        step: stepNo,
        tick: "",
        t: s.startedAt,
        durMs: s.durationMs,
        gapMs: null,
        cacheCold: false,
        isolated: false,
        input: billed,
        billed,
        saved: s.compactionSavedTokens,
        cacheRead: s.cacheReadTokens,
        cacheWrite: s.cacheCreationTokens,
        output: s.outputTokens,
      });
    }
  });

  // Flag step rows with no adjacent step (neighbors are gaps or edges) — single-step
  // turns and single-step tasks — so they're drawn as dots instead of vanishing.
  display.forEach((d, i) => {
    if (d.isGap || d.isLanding) return;
    const hasStepNeighbor = (i > 0 && !display[i - 1].isGap) || (i < display.length - 1 && !display[i + 1].isGap);
    d.isolated = !hasStepNeighbor;
  });

  // Reserve at least MIN_SLOTS x-slots: pad the right with empty placeholder rows (all series
  // null → nothing drawn, blank ticks) so recharts allocates 1/MIN_SLOTS width per real step
  // and short tasks left-anchor instead of stretching across the full width. Landing rows
  // share their step's x (allowDuplicatedCategory=false), so slots = non-landing row count.
  // Padded after the isolation pass so real rows' neighbor flags are unaffected.
  const slotCount = display.filter((d) => !d.isLanding).length;
  for (let p = 0; slotCount + p < MIN_SLOTS; p++) {
    display.push({
      key: `pad-${p}`,
      x: `pad-${p}`,
      isGap: false,
      isLanding: false,
      step: null,
      tick: "",
      t: null,
      durMs: null,
      gapMs: null,
      cacheCold: false,
      isolated: false,
      input: null,
      billed: null,
      saved: null,
      cacheRead: null,
      cacheWrite: null,
      output: null,
    });
  }

  const gapRows = display.filter((d) => d.isGap);
  // Ticks keyed by the axis category `x`; landing rows share their step's `x`, so they're
  // excluded to avoid overwriting the step's label with a blank.
  const tickOf = new Map(display.filter((d) => !d.isLanding).map((d) => [d.x, d.tick]));
  // Thin ticks to ~12 across the axis so step numbers don't collide on long tasks.
  const tickInterval = Math.max(0, Math.floor(display.length / 12));

  // Compaction trigger + hysteresis target, drawn directly on the input axis. Both are already
  // in full-prompt space (window口径: gating compares `trigger` against `predictedTokens`, which
  // = measured `inputTokens` + increment and thus already includes system+tools overhead). The
  // plotted `input`/`billed` series are likewise full-prompt (measured inputTokens), so the lines
  // are `trigger` / `stop` as-is — adding overhead would raise them one overhead above where
  // compaction actually fires. `trigger` is the high watermark (crossing it fires compaction); `stop`
  // is the low watermark, the hysteresis floor compaction pulls context back down to — the same
  // emerald line the budget panel marks. Labels for both come from the shared `tasks.detail.watermark`
  // keys, so the gauge and this chart never drift.
  const maxInput = display.reduce((m, d) => Math.max(m, d.input ?? 0), 0);
  const compactionLine = budget ? budget.trigger : null;
  const targetLine = budget ? budget.stop : null;
  // Anchor the y-axis top to the compaction threshold so the threshold (and target) lines are
  // always in view and every step reads against them — the whole point of the chart is "how close
  // is this task to compacting". Headroom above whichever is larger, since a compaction step's
  // pre-drop peak can overshoot the trigger. Falls back to auto-scale when there's no budget.
  const yMax = compactionLine != null ? Math.round(Math.max(maxInput, compactionLine) * 1.08) : null;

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
            <AreaChart data={display} margin={{ left: 4, right: 8, top: 8 }}>
              <defs>
                <linearGradient id="tokenInput" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="var(--color-input)" stopOpacity={0.25} />
                  <stop offset="95%" stopColor="var(--color-input)" stopOpacity={0} />
                </linearGradient>
                <linearGradient id="tokenCache" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="var(--color-cacheRead)" stopOpacity={0.3} />
                  <stop offset="95%" stopColor="var(--color-cacheRead)" stopOpacity={0} />
                </linearGradient>
                <linearGradient id="tokenCacheWrite" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="var(--color-cacheWrite)" stopOpacity={0.3} />
                  <stop offset="95%" stopColor="var(--color-cacheWrite)" stopOpacity={0} />
                </linearGradient>
                <linearGradient id="tokenOutput" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="var(--color-output)" stopOpacity={0.3} />
                  <stop offset="95%" stopColor="var(--color-output)" stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid vertical={false} strokeDasharray="3 3" />
              {targetLine != null && (
                <ReferenceLine
                  y={targetLine}
                  stroke="var(--color-emerald-600)"
                  strokeDasharray="4 4"
                  strokeWidth={1.5}
                  label={{
                    value: t("tasks.detail.watermark.low"),
                    position: "insideBottomRight",
                    fontSize: 10,
                    fill: "var(--color-emerald-600)",
                  }}
                />
              )}
              {compactionLine != null && (
                <ReferenceLine
                  y={compactionLine}
                  stroke="var(--color-usage-limit)"
                  strokeDasharray="4 4"
                  strokeWidth={1.5}
                  label={{
                    value: t("tasks.detail.watermark.high"),
                    position: "insideTopRight",
                    fontSize: 10,
                    fill: "var(--color-usage-limit)",
                  }}
                />
              )}
              {gapRows.map((g) => (
                <ReferenceLine
                  key={g.key}
                  x={g.x}
                  stroke="var(--color-usage-cache-write)"
                  strokeOpacity={g.cacheCold ? 1 : 0.35}
                  strokeDasharray="2 4"
                  strokeWidth={1}
                  label={{
                    value: g.gapMs != null ? formatDuration(0, g.gapMs) : "",
                    position: "insideTop",
                    fontSize: 9,
                    fill: "var(--color-usage-cache-write)",
                    fillOpacity: g.cacheCold ? 1 : 0.55,
                  }}
                />
              ))}
              <XAxis
                dataKey="x"
                type="category"
                // Merge a compaction step's step+landing rows (same `x`) onto one band
                // center, so the input line falls vertically between them instead of the
                // landing claiming its own slot.
                allowDuplicatedCategory={false}
                axisLine={false}
                tickLine={false}
                tick={{ fontSize: 11 }}
                interval={tickInterval}
                tickFormatter={(v) => tickOf.get(v as string) ?? ""}
              />
              <YAxis
                // Top pinned to the compaction threshold (+ headroom) so the threshold and target
                // lines are always visible and each step reads as a fraction of the budget.
                domain={yMax != null ? [0, yMax] : undefined}
                allowDataOverflow={false}
                axisLine={false}
                tickLine={false}
                tick={{ fontSize: 11 }}
                tickFormatter={formatTokens}
                width={45}
              />
              <ChartTooltip
                content={
                  <ChartTooltipContent
                    // Read step/time/gap off the data payload — the category `value`
                    // arg here is the row key, not a series label.
                    labelFormatter={(_label, payload) => {
                      const p = payload?.[0]?.payload as ChartRow | undefined;
                      if (!p || p.isGap) return null;
                      return (
                        <div className="flex flex-col gap-0.5">
                          <span>{t("tasks.detail.chart.step", { n: p.step })}</span>
                          {p.t != null && <span className="text-muted-foreground text-xs">{timeFmt.format(p.t)}</span>}
                          {p.durMs != null && (
                            <span className="text-muted-foreground text-xs">
                              {t("tasks.detail.chart.stepDuration", { d: formatDuration(0, p.durMs) })}
                            </span>
                          )}
                          {p.gapMs != null && (
                            <span className={cn("text-xs", p.cacheCold ? "text-rose-500" : "text-muted-foreground")}>
                              {t("tasks.detail.chart.sincePrev", { d: formatDuration(0, p.gapMs) })}
                              {p.cacheCold ? ` · ${t("tasks.detail.chart.cacheCold")}` : ""}
                            </span>
                          )}
                          {p.saved != null && p.saved > 0 && p.billed != null && (
                            <span className="text-xs" style={{ color: "var(--color-usage-input)" }}>
                              {t("tasks.detail.chart.drop", {
                                billed: formatTokens(p.billed),
                                saved: formatTokens(p.saved),
                              })}
                            </span>
                          )}
                        </div>
                      );
                    }}
                  />
                }
              />
              <Area
                type="linear"
                dataKey="input"
                stroke="var(--color-input)"
                strokeWidth={2}
                fill="url(#tokenInput)"
                connectNulls={false}
                dot={<TrendDot color="var(--color-input)" />}
              />
              <Area
                type="linear"
                dataKey="cacheRead"
                stroke="var(--color-cacheRead)"
                strokeWidth={2}
                fill="url(#tokenCache)"
                connectNulls={false}
                dot={<TrendDot color="var(--color-cacheRead)" />}
              />
              <Area
                type="linear"
                dataKey="cacheWrite"
                stroke="var(--color-cacheWrite)"
                strokeWidth={2}
                fill="url(#tokenCacheWrite)"
                connectNulls={false}
                dot={<TrendDot color="var(--color-cacheWrite)" />}
              />
              <Area
                type="linear"
                dataKey="output"
                stroke="var(--color-output)"
                strokeWidth={2}
                fill="url(#tokenOutput)"
                connectNulls={false}
                dot={<TrendDot color="var(--color-output)" />}
              />
              <ChartLegend content={<ChartLegendContent />} />
            </AreaChart>
          </ChartContainer>
        )}
      </CardContent>
    </Card>
  );
}
