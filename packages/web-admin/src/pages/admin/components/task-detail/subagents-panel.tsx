import { Bot, Loader2 } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@aibuddy/app/components/ui/table";
import { cn } from "@aibuddy/app/lib/utils";
import type { AdminSubagentRun } from "@aibuddy/web-admin/contracts/admin.contract";

import { formatDuration, formatTokens } from "../task-format";

export function SubagentsPanel({
  subagents,
  loading,
}: {
  subagents: AdminSubagentRun[] | undefined;
  loading: boolean;
}) {
  const { t } = useTranslation("admin");

  if (loading) {
    return (
      <div className="flex justify-center py-8">
        <Loader2 className="text-muted-foreground size-5 animate-spin" />
      </div>
    );
  }

  const runs = subagents ?? [];
  if (runs.length === 0) {
    return <p className="text-muted-foreground py-8 text-center text-sm">{t("tasks.detail.subagents.empty")}</p>;
  }

  return (
    <div className="border-border overflow-hidden rounded-lg border">
      <Table>
        <TableHeader className="bg-muted/40">
          <TableRow>
            <TableHead>{t("tasks.detail.subagents.type")}</TableHead>
            <TableHead>{t("tasks.col.model")}</TableHead>
            <TableHead className="text-right">{t("tasks.detail.subagents.steps")}</TableHead>
            <TableHead className="text-right">{t("tasks.col.tokens")}</TableHead>
            <TableHead>{t("tasks.detail.subagents.status")}</TableHead>
            <TableHead className="text-right">{t("tasks.detail.subagents.duration")}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {runs.map((r) => (
            <TableRow key={r.id}>
              <TableCell>
                <span className="inline-flex items-center gap-1.5 font-medium">
                  <Bot className="text-muted-foreground size-3.5" />
                  {r.agentType}
                </span>
              </TableCell>
              <TableCell className="text-muted-foreground text-xs">{r.modelId || "—"}</TableCell>
              <TableCell className="text-right text-xs tabular-nums">{r.steps}</TableCell>
              <TableCell className="text-right text-xs tabular-nums">{formatTokens(r.totalTokens)}</TableCell>
              <TableCell>
                <span
                  className={cn(
                    "text-xs",
                    r.status === "error" || r.status === "failed"
                      ? "text-rose-500"
                      : r.status === "completed"
                        ? "text-emerald-600 dark:text-emerald-400"
                        : "text-muted-foreground",
                  )}
                >
                  {r.status}
                </span>
              </TableCell>
              <TableCell className="text-right text-xs tabular-nums">
                {r.startedAt && r.completedAt ? formatDuration(r.startedAt, r.completedAt) : "—"}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
