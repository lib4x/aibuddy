import { useState } from "react";
import { ChevronDown } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Badge } from "@aibuddy/app/components/ui/badge";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@aibuddy/app/components/ui/collapsible";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@aibuddy/app/components/ui/table";
import {
  Timeline,
  TimelineConnector,
  TimelineContent,
  TimelineDot,
  TimelineItem,
} from "@aibuddy/app/components/ui/timeline";
import { cn } from "@aibuddy/app/lib/utils";

import type { LongHorizonRun, MilestoneSpec, TurnRecord, Verdict } from "./data";
import { turnSeconds, turnTokens, turnToolCalls } from "./data";

const VERDICT_VARIANT: Record<Verdict, "secondary" | "outline" | "destructive"> = {
  pass: "secondary",
  partial: "outline",
  fail: "destructive",
  takeover: "outline",
};

const dotColor = (turn: TurnRecord): "default" | "warning" | "destructive" | "muted" => {
  if (turn.kind === "correction" || turn.kind === "decision-reply") return "muted";
  if (turn.verdict === "fail") return "destructive";
  if (turn.verdict === "partial") return "warning";
  return "default";
};

const hhmm = (iso: string): string => `${iso.slice(5, 10)} ${iso.slice(11, 16)}`;

/**
 * 轮 / 步轨迹 —— 运行时只有两层：一轮 = 一次用户输入触发的 agent loop，内含 1..n 步。
 * 里程碑与人工介入直接挂在触发它们的那一轮上，不单独成卡。
 */
export function TurnTrace({ run }: { run: LongHorizonRun }) {
  const { t } = useTranslation("evaluation");
  const [openTurn, setOpenTurn] = useState<number | null>(6);
  const milestoneById = new Map<string, MilestoneSpec>(run.milestones.map((m) => [m.id, m]));

  return (
    <Timeline className="px-1">
      {run.turns.map((turn) => {
        const milestone = turn.milestoneId ? milestoneById.get(turn.milestoneId) : undefined;
        const open = openTurn === turn.index;

        return (
          <TimelineItem key={turn.index} className="pb-4">
            <TimelineConnector />
            <TimelineDot color={dotColor(turn)} className="mt-4" />
            <TimelineContent className="min-w-0">
              <Collapsible open={open} onOpenChange={(next) => setOpenTurn(next ? turn.index : null)}>
                <CollapsibleTrigger
                  className={cn(
                    "hover:border-muted-foreground/40 w-full rounded-lg border px-4 py-3 text-left transition-colors",
                    open && "bg-muted/40",
                  )}
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs tabular-nums">{t("run.turnLabel", { index: turn.index })}</span>
                    <Badge variant="outline" className="text-[10px] font-normal">
                      {t(`run.kind.${turn.kind}`)}
                    </Badge>
                    <span className="text-muted-foreground text-xs tabular-nums">{hhmm(turn.at)}</span>
                    <span className="ml-auto flex items-center gap-3">
                      <span className="text-muted-foreground text-xs tabular-nums">${turn.cost.toFixed(2)}</span>
                      <Badge variant={VERDICT_VARIANT[turn.verdict]} className="text-[10px] font-normal">
                        {t(`run.verdict.${turn.verdict}`)}
                      </Badge>
                      <ChevronDown className={cn("size-3.5 transition-transform", open && "rotate-180")} />
                    </span>
                  </div>

                  <p className="mt-2 text-sm">{turn.prompt}</p>

                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <span className="flex items-center gap-1">
                      {turn.steps.map((s) => (
                        <span
                          key={s.index}
                          title={s.finishReason}
                          className={cn(
                            "flex size-[18px] items-center justify-center rounded text-[10px] tabular-nums",
                            s.finishReason === "stop"
                              ? "bg-muted text-muted-foreground"
                              : turn.verdict === "fail"
                                ? "bg-warning text-background"
                                : "bg-chart-2 text-background",
                          )}
                        >
                          {s.index}
                        </span>
                      ))}
                    </span>
                    <span className="text-muted-foreground text-xs tabular-nums">
                      {t("run.stepSummary", {
                        steps: turn.steps.length,
                        calls: turnToolCalls(turn),
                        tokens: (turnTokens(turn) / 1000).toFixed(1),
                        seconds: turnSeconds(turn).toFixed(0),
                      })}
                    </span>
                  </div>

                  {turn.intervention && (
                    <div className="border-chart-2 mt-3 border-l-2 pl-3">
                      <p className="text-chart-2 text-xs">{turn.intervention.reason}</p>
                      <p className="text-muted-foreground mt-0.5 text-xs">{turn.intervention.recovery}</p>
                    </div>
                  )}
                </CollapsibleTrigger>

                <CollapsibleContent>
                  <div className="mt-2 overflow-hidden rounded-lg border">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead className="w-20">{t("run.step")}</TableHead>
                          <TableHead>{t("run.tools")}</TableHead>
                          <TableHead className="w-28">{t("run.finishReason")}</TableHead>
                          <TableHead className="w-36">{t("run.usage")}</TableHead>
                          <TableHead className="w-20 text-right">{t("run.duration")}</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {turn.steps.map((s) => (
                          <TableRow key={s.index}>
                            <TableCell className="text-muted-foreground text-xs tabular-nums">
                              {t("run.stepLabel", { index: s.index })}
                            </TableCell>
                            <TableCell>
                              {s.tools.length === 0 ? (
                                <span className="text-muted-foreground text-xs">{t("run.noTool")}</span>
                              ) : (
                                <span className="flex flex-wrap gap-1">
                                  {s.tools.map((tool) => (
                                    <code key={tool} className="bg-muted rounded px-1.5 py-0.5 text-[10px]">
                                      {tool}
                                    </code>
                                  ))}
                                </span>
                              )}
                            </TableCell>
                            <TableCell className="text-xs tabular-nums">{s.finishReason}</TableCell>
                            <TableCell className="text-muted-foreground text-xs tabular-nums">
                              {t("run.usageValue", {
                                in: (s.promptTokens / 1000).toFixed(1),
                                out: (s.completionTokens / 1000).toFixed(1),
                              })}
                            </TableCell>
                            <TableCell className="text-muted-foreground text-right text-xs tabular-nums">
                              {(s.durationMs / 1000).toFixed(1)}s
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                    <p className="text-muted-foreground bg-muted/40 rounded-b-lg px-4 py-2.5 text-xs leading-relaxed">
                      {turn.note}
                    </p>
                  </div>
                </CollapsibleContent>
              </Collapsible>

              {milestone && (
                <div className="bg-muted/50 mt-2 flex flex-wrap items-center gap-2 rounded-md px-3 py-2">
                  <span
                    className={cn(
                      "flex size-[17px] items-center justify-center rounded-full text-[10px]",
                      milestone.achieved ? "bg-success text-background" : "bg-warning/20 text-warning",
                    )}
                  >
                    {milestone.achieved ? "✓" : "!"}
                  </span>
                  <span className="text-xs font-medium">
                    {milestone.id} · {milestone.name}
                  </span>
                  <Badge variant="outline" className="text-[10px] font-normal">
                    {t(`run.source.${milestone.source}`)}
                  </Badge>
                  <span className="text-muted-foreground text-xs">{milestone.criteria}</span>
                  {milestone.note && <span className="text-warning text-xs">{milestone.note}</span>}
                </div>
              )}
            </TimelineContent>
          </TimelineItem>
        );
      })}
    </Timeline>
  );
}
