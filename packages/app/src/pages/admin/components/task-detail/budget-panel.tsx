import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Gauge } from "lucide-react";

import { cn } from "@/lib/utils";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { AdminTaskDetail, AdminTaskStep } from "@/contracts/admin.contract";

import { formatTokens } from "../task-format";

/**
 * Context-budget panel — the compaction threshold rendered against real usage so an
 * operator can tell at a glance whether a task is on a healthy path.
 *
 * Everything is shown in **model-input space** (the axis `step.inputTokens`, the steps
 * table, and the token-trend chart all use): the full prompt the provider counted, incl.
 * system + tool definitions. The engine computes its `trigger` in history-only space, so
 * we map it onto the input axis by adding the measured overhead back:
 *   compaction line (input space) = trigger + instructionsTokens + toolsTokens
 * which equals `contextWindow − outputReserve − buffer`. The gauge fill is the latest
 * step's input; its color is the health zone (green safe · amber in the hysteresis band ·
 * red past the compaction line).
 */
export function BudgetPanel({ task, steps }: { task: AdminTaskDetail; steps: AdminTaskStep[] | undefined }) {
  const { t } = useTranslation("admin");
  const b = task.budget;

  if (!b) {
    return <p className="text-muted-foreground text-xs">{t("tasks.detail.budget.none")}</p>;
  }

  const overhead = b.instructionsTokens + b.toolsTokens;
  // Map the engine's history-space thresholds onto the model-input axis.
  const compactionLine = b.trigger + overhead;
  const stopLine = b.stop + overhead;

  const rows = steps ?? [];
  const latestInput = rows.length > 0 ? rows[rows.length - 1].inputTokens : 0;
  const peakInput = rows.reduce((m, s) => Math.max(m, s.inputTokens), 0);
  const compactions = rows.filter((s) => s.compactionSavedTokens > 0);
  const savedTotal = compactions.reduce((s, x) => s + x.compactionSavedTokens, 0);

  const pct = (n: number) => `${Math.min(100, Math.max(0, (n / b.contextWindow) * 100))}%`;
  const fillPct = pct(latestInput);

  const zone = latestInput >= compactionLine ? "over" : latestInput >= stopLine ? "near" : "safe";
  const fillColor =
    zone === "over" ? "bg-rose-500" : zone === "near" ? "bg-amber-500" : "bg-emerald-500";
  const zoneText =
    zone === "over"
      ? "text-rose-600 dark:text-rose-400"
      : zone === "near"
        ? "text-amber-600 dark:text-amber-400"
        : "text-emerald-600 dark:text-emerald-400";

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <Gauge className="text-muted-foreground size-4" />
          {t("tasks.detail.budget.title")}
        </CardTitle>
        <CardDescription>{t("tasks.detail.budget.subtitle")}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        {/* Gauge: latest input fill vs context window, with compaction + stop markers. */}
        <div>
          <div className="mb-1.5 flex items-baseline justify-between text-xs">
            <span className={cn("font-medium tabular-nums", zoneText)}>
              {t("tasks.detail.budget.latest", { tokens: formatTokens(latestInput) })}
            </span>
            <span className="bg-muted text-muted-foreground rounded-full px-2 py-0.5 tabular-nums">
              {formatTokens(b.contextWindow)}
            </span>
          </div>
          <div className="bg-muted relative h-3 w-full overflow-hidden rounded-full">
            <div className={cn("absolute inset-y-0 left-0 rounded-full", fillColor)} style={{ width: fillPct }} />
            {/* fixed-overhead floor (system instructions + tool defs) — always consumed */}
            <div
              className="absolute inset-y-0 left-0 border-r border-background/70 bg-foreground/15"
              style={{ width: pct(overhead) }}
            />
            {/* stop marker (entering hysteresis band) */}
            <Marker leftPct={pct(stopLine)} className="bg-amber-500/60" />
            {/* compaction trigger marker */}
            <Marker leftPct={pct(compactionLine)} className="bg-rose-500" />
          </div>
          <div className="text-muted-foreground mt-1.5 flex items-center gap-3 text-2xs">
            <Legend className="bg-foreground/15" label={t("tasks.detail.budget.markOverhead")} />
            <Legend className="bg-rose-500" label={t("tasks.detail.budget.markCompaction")} />
            <Legend className="bg-amber-500/60" label={t("tasks.detail.budget.markStop")} />
            {peakInput > latestInput && (
              <span className="bg-muted ml-auto rounded-full px-2 py-0.5 tabular-nums">
                {t("tasks.detail.budget.peak", { tokens: formatTokens(peakInput) })}
              </span>
            )}
          </div>
        </div>

        {/* Stat chips. */}
        <div className="grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-4">
          <Stat label={t("tasks.detail.budget.window")} value={formatTokens(b.contextWindow)} />
          <Stat
            label={t("tasks.detail.budget.compactAt")}
            value={formatTokens(compactionLine)}
            hint={<span className="block text-center text-balance">{t("tasks.detail.budget.compactAtHint")}</span>}
          />
          <Stat
            label={t("tasks.detail.budget.overhead")}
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
          <Stat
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
        </div>
      </CardContent>
    </Card>
  );
}

function Marker({ leftPct, className }: { leftPct: string; className: string }) {
  return <div className={cn("absolute inset-y-0 w-0.5", className)} style={{ left: leftPct }} />;
}

function Legend({ className, label }: { className: string; label: string }) {
  return (
    <span className="flex items-center gap-1">
      <span className={cn("inline-block h-2 w-0.5", className)} />
      {label}
    </span>
  );
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: ReactNode }) {
  const labelEl = (
    <p className={cn("text-muted-foreground text-xs", hint && "w-fit decoration-muted-foreground/40 underline decoration-dotted underline-offset-2")}>
      {label}
    </p>
  );
  return (
    <div className="min-w-0">
      {hint ? (
        <Tooltip>
          <TooltipTrigger asChild>{labelEl}</TooltipTrigger>
          <TooltipContent className="max-w-sm">{hint}</TooltipContent>
        </Tooltip>
      ) : (
        labelEl
      )}
      <p className="text-foreground text-sm font-semibold tabular-nums">{value}</p>
    </div>
  );
}
