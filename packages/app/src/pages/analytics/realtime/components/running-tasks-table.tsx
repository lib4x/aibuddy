import { Icon } from "@iconify/react";
import { useTranslation } from "react-i18next";

import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

import type { RunningTask } from "../data";
import { runningTasks } from "../data";

function formatElapsed(sec: number): string {
  if (sec < 60) return `${sec}s`;
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}m ${s.toString().padStart(2, "0")}s`;
}

function formatTokens(n: number): string {
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(n);
}

const TIER_TONE: Record<RunningTask["tier"], string> = {
  lite: "bg-slate-500/10 text-slate-600",
  pro: "bg-cyan-500/10 text-cyan-600",
  ultra: "bg-violet-500/10 text-violet-600",
};

export function RunningTasksTable() {
  const { t } = useTranslation("analytics");

  return (
    <div className="col-span-12">
      <Card>
        <CardHeader>
          <div className="flex min-w-0 items-center justify-between gap-2">
            <CardTitle className="text-base">{t("realtime.runningTasks.title")}</CardTitle>
            <Badge variant="secondary" className="tabular-nums">
              {runningTasks.length}
            </Badge>
          </div>
        </CardHeader>
        <CardContent className="p-0">
          {runningTasks.length === 0 ? (
            <div className="text-muted-foreground px-6 py-12 text-center text-sm">
              {t("realtime.runningTasks.empty")}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t("realtime.runningTasks.col.task")}</TableHead>
                    <TableHead>{t("realtime.runningTasks.col.user")}</TableHead>
                    <TableHead>{t("realtime.runningTasks.col.model")}</TableHead>
                    <TableHead>{t("realtime.runningTasks.col.tier")}</TableHead>
                    <TableHead>{t("realtime.runningTasks.col.currentTool")}</TableHead>
                    <TableHead className="text-right">{t("realtime.runningTasks.col.elapsed")}</TableHead>
                    <TableHead className="text-right">{t("realtime.runningTasks.col.tokens")}</TableHead>
                    <TableHead className="text-right">{t("realtime.runningTasks.col.startedAt")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {runningTasks.map((task) => (
                    <TableRow key={task.id}>
                      <TableCell>
                        <div className="flex items-center gap-2">
                          <span className="relative flex size-2 shrink-0">
                            <span className="absolute inline-flex size-full animate-ping rounded-full bg-emerald-500 opacity-60 motion-reduce:animate-none" />
                            <span className="relative inline-flex size-2 rounded-full bg-emerald-500" />
                          </span>
                          <span className="text-foreground max-w-[28ch] truncate font-medium">{task.title}</span>
                        </div>
                      </TableCell>
                      <TableCell className="text-muted-foreground">{task.user}</TableCell>
                      <TableCell className="tabular-nums">{task.model}</TableCell>
                      <TableCell>
                        <span
                          className={cn(
                            "inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium capitalize",
                            TIER_TONE[task.tier],
                          )}
                        >
                          {task.tier}
                        </span>
                      </TableCell>
                      <TableCell>
                        {task.currentTool ? (
                          <span className="text-foreground inline-flex items-center gap-1.5 text-xs">
                            <Icon icon="mdi:hammer-wrench" className="size-3.5 text-violet-500" />
                            {task.currentTool}
                          </span>
                        ) : (
                          <span className="text-muted-foreground inline-flex items-center gap-1.5 text-xs">
                            <Icon icon="mdi:waves" className="size-3.5" />
                            streaming
                          </span>
                        )}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{formatElapsed(task.elapsedSec)}</TableCell>
                      <TableCell className="text-right tabular-nums">{formatTokens(task.tokens)}</TableCell>
                      <TableCell className="text-muted-foreground text-right tabular-nums">{task.startedAt}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
