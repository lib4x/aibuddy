import { Loader2 } from "lucide-react";
import { useTranslation } from "react-i18next";

import { cn } from "@/lib/utils";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { AdminTaskStep } from "@/contracts/admin.contract";

import { formatDuration, formatTokens } from "../task-format";

/** Color the step's finish-reason dot/text — green = clean stop, blue = went to
 *  tools, amber = hit length, rose = error/filtered, muted = other. */
function finishColor(reason: string | null): string {
  switch (reason) {
    case "stop":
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

function dotColor(reason: string | null): string {
  switch (reason) {
    case "stop":
      return "bg-emerald-500";
    case "tool-calls":
      return "bg-blue-500";
    case "length":
      return "bg-amber-500";
    case "error":
    case "content-filter":
      return "bg-rose-500";
    default:
      return "bg-muted-foreground";
  }
}

function ToolCell({ step }: { step: AdminTaskStep }) {
  if (step.toolCallCount === 0) return <span className="text-muted-foreground">—</span>;
  const shown = step.toolNames.slice(0, 2).join(", ");
  const extra = step.toolNames.length - 2;
  const label = extra > 0 ? `${shown} +${extra}` : shown || String(step.toolCallCount);
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="truncate">{label}</span>
      </TooltipTrigger>
      <TooltipContent className="max-w-xs break-words">
        {step.toolNames.join(", ") || step.toolCallCount}
      </TooltipContent>
    </Tooltip>
  );
}

export function StepsPanel({ steps, loading }: { steps: AdminTaskStep[] | undefined; loading: boolean }) {
  const { t } = useTranslation("admin");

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

  const totalDuration = rows.reduce((s, x) => s + (x.durationMs ?? 0), 0);

  return (
    <div className="space-y-3">
      <p className="text-muted-foreground text-xs">
        {t("tasks.detail.steps.summary", {
          steps: rows.length,
          duration: formatDuration(0, totalDuration),
        })}
      </p>
      <div className="border-border overflow-hidden rounded-lg border">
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
            {rows.map((s, i) => {
              // Derived on read from the two raw columns — not stored.
              const errPct =
                s.predictedInputTokens != null && s.inputTokens > 0
                  ? Math.round(((s.predictedInputTokens - s.inputTokens) / s.inputTokens) * 1000) / 10
                  : null;
              const outlier = errPct != null && Math.abs(errPct) > 25;
              // `stepIndex` resets per turn, so it's neither unique (bad React key)
              // nor monotonic. Use the chronological render position instead.
              return (
                <TableRow key={`${s.createdAt}-${s.stepIndex}`}>
                  <TableCell className="text-muted-foreground tabular-nums">{i + 1}</TableCell>
                  <TableCell>
                    <span className={cn("inline-flex items-center gap-1.5 text-xs", finishColor(s.finishReason))}>
                      <span className={cn("size-2 rounded-full", dotColor(s.finishReason))} />
                      {s.finishReason ?? "—"}
                    </span>
                  </TableCell>
                  <TableCell className="text-right text-xs tabular-nums">{formatTokens(s.inputTokens)}</TableCell>
                  <TableCell className="text-right text-xs tabular-nums">{formatTokens(s.outputTokens)}</TableCell>
                  <TableCell className="text-right text-xs font-medium tabular-nums">
                    {formatTokens(s.totalTokens)}
                  </TableCell>
                  <TableCell className="text-muted-foreground text-right text-xs tabular-nums">
                    {s.cacheReadTokens || s.cacheCreationTokens ? (
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <span>
                            {formatTokens(s.cacheReadTokens)}
                            <span className="text-muted-foreground/60"> / {formatTokens(s.cacheCreationTokens)}</span>
                          </span>
                        </TooltipTrigger>
                        <TooltipContent>{t("tasks.detail.steps.cacheHint")}</TooltipContent>
                      </Tooltip>
                    ) : (
                      "—"
                    )}
                  </TableCell>
                  <TableCell className="text-right text-xs tabular-nums">
                    {s.compactionSavedTokens > 0 ? (
                      <span className="text-violet-600 dark:text-violet-400">
                        −{formatTokens(s.compactionSavedTokens)}
                      </span>
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </TableCell>
                  <TableCell className="max-w-[10rem] text-xs">
                    <ToolCell step={s} />
                  </TableCell>
                  <TableCell className="text-right text-xs tabular-nums">
                    {s.predictedInputTokens != null ? (
                      <span className="inline-flex items-baseline gap-1.5">
                        <span className="text-muted-foreground">{formatTokens(s.predictedInputTokens)}</span>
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
                    {s.durationMs != null ? formatDuration(0, s.durationMs) : "—"}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}
