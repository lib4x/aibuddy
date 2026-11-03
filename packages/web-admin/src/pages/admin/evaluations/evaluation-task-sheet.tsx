import { Bot, CalendarClock } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { EvaluationSignal, EvaluationSource, EvaluationTaskRow, TaskEvalVerdict } from "@aibuddy/common";
import { Badge } from "@aibuddy/app/components/ui/badge";
import { ScrollAreaShadow } from "@aibuddy/app/components/ui/scroll-area-shadow";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@aibuddy/app/components/ui/sheet";
import { Skeleton } from "@aibuddy/app/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@aibuddy/app/components/ui/table";
import { useRouter } from "@aibuddy/app/context/router-context";
import { cn } from "@aibuddy/app/lib/utils";
import type { AdminTaskStatus } from "@aibuddy/web-admin/contracts/admin.contract";
import { useAdminEvaluationTasks, useAdminEvaluationTasksByVersion } from "@aibuddy/web-admin/hooks/use-admin";

import { formatDateTime } from "../components/task-format";
import { TaskStatusBadge } from "../components/task-status";
import { formatDuration, formatUsd, orDash } from "./format";

export type DrillTarget =
  | { kind: "signal"; signal: EvaluationSignal }
  | { kind: "version"; configHash: string; modelSlug: string | null; label: string };

const VERDICT_BADGE: Record<TaskEvalVerdict, string> = {
  passed: "border-emerald-500/40 text-emerald-600 dark:text-emerald-400",
  partial: "border-amber-500/40 text-amber-600 dark:text-amber-400",
  failed: "border-rose-500/40 text-rose-600 dark:text-rose-400",
};

/** Active rows read as running — the drill-down does not split out awaiting-input. */
const statusOf = (row: EvaluationTaskRow): AdminTaskStatus =>
  row.isActive ? "running" : ((row.finishReason ?? "completed") as AdminTaskStatus);

function SignalSheet({ days, source, signal }: { days: number; source: EvaluationSource; signal: EvaluationSignal }) {
  const { t, i18n } = useTranslation("evaluation");
  const { navigate } = useRouter();
  const list = useAdminEvaluationTasks(days, source, signal);
  const data = list.data?.signal === signal ? list.data : undefined;

  return (
    <>
      <SheetHeader className="pr-12">
        <SheetTitle>{t(`drill.signal.${signal}`)}</SheetTitle>
        <SheetDescription>
          {data ? t("drill.subtitle", { total: data.total, shown: data.items.length, days }) : t("drill.loading")}
        </SheetDescription>
      </SheetHeader>
      <ScrollAreaShadow className="min-h-0 flex-1">
        <TaskRows
          items={data?.items}
          signal={signal}
          days={days}
          i18nLanguage={i18n.language}
          t={t}
          navigate={navigate}
        />
      </ScrollAreaShadow>
    </>
  );
}

function VersionSheet({
  days,
  source,
  configHash,
  modelSlug,
  label,
}: {
  days: number;
  source: EvaluationSource;
  configHash: string;
  modelSlug: string | null;
  label: string;
}) {
  const { t, i18n } = useTranslation("evaluation");
  const { navigate } = useRouter();
  const list = useAdminEvaluationTasksByVersion(days, source, configHash, modelSlug);
  const data = list.data?.configHash === configHash ? list.data : undefined;

  return (
    <>
      <SheetHeader className="pr-12">
        <SheetTitle>{t("configVersions.drillTitle", { label })}</SheetTitle>
        <SheetDescription>
          {data ? t("drill.subtitle", { total: data.total, shown: data.items.length, days }) : t("drill.loading")}
        </SheetDescription>
      </SheetHeader>
      <ScrollAreaShadow className="min-h-0 flex-1">
        <TaskRows
          items={data?.items}
          signal={null}
          days={days}
          i18nLanguage={i18n.language}
          t={t}
          navigate={navigate}
        />
      </ScrollAreaShadow>
    </>
  );
}

function TaskRows({
  items,
  signal,
  days: _days,
  i18nLanguage,
  t,
  navigate,
}: {
  items: EvaluationTaskRow[] | undefined;
  signal: EvaluationSignal | null;
  days: number;
  i18nLanguage: string;
  t: (key: string, opts?: Record<string, unknown>) => string;
  navigate: (path: string) => void;
}) {
  if (!items) {
    return (
      <div className="flex flex-col gap-2 p-4">
        {Array.from({ length: 6 }, (_, i) => (
          <Skeleton key={i} className="h-10 w-full" />
        ))}
      </div>
    );
  }
  if (items.length === 0) {
    return <p className="text-muted-foreground py-16 text-center text-sm">{t("drill.empty")}</p>;
  }
  return (
    <Table className="table-fixed">
      <TableHeader>
        <TableRow>
          <TableHead>{t("drill.col.task")}</TableHead>
          <TableHead className="w-28">{t("drill.col.status")}</TableHead>
          <TableHead className="w-20 text-right">{t("drill.col.turns")}</TableHead>
          <TableHead className="w-20 text-right">{t("drill.col.slowestTurn")}</TableHead>
          <TableHead className="w-20 text-right">{t("drill.col.cost")}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {items.map((row) => (
          <TableRow key={row.id} className="cursor-pointer" onClick={() => navigate(`/admin/tasks/${row.id}?tab=eval`)}>
            <TableCell>
              <div className="flex min-w-0 flex-col gap-1">
                <span className="flex min-w-0 items-center gap-1.5 text-sm">
                  {row.scheduled && <CalendarClock className="text-muted-foreground size-3.5 shrink-0" />}
                  <span className="truncate">{row.title ?? t("drill.untitled")}</span>
                </span>
                <span className="flex flex-wrap items-center gap-1.5">
                  <span className="text-muted-foreground text-xs tabular-nums">
                    {formatDateTime(row.createdAt, i18nLanguage)}
                  </span>
                  {row.signals
                    .filter((s) => s !== signal)
                    .map((s) => (
                      <Badge key={s} variant="outline" className="text-2xs font-normal">
                        {t(`drill.signal.${s}`)}
                      </Badge>
                    ))}
                  {row.evalResult && (
                    <Badge
                      variant="outline"
                      className={cn(
                        "text-2xs flex items-center gap-1 font-medium",
                        VERDICT_BADGE[row.evalResult.verdict],
                      )}
                    >
                      <Bot className="size-2.5" />
                      {t(`judge.verdict.${row.evalResult.verdict}`)}
                    </Badge>
                  )}
                </span>
              </div>
            </TableCell>
            <TableCell>
              <TaskStatusBadge status={statusOf(row)} />
            </TableCell>
            <TableCell className="text-right text-xs tabular-nums">
              {row.turns} / {row.steps}
            </TableCell>
            <TableCell className="text-right text-xs tabular-nums">{orDash(row.maxTurnMs, formatDuration)}</TableCell>
            <TableCell className="text-right text-xs tabular-nums">{orDash(row.cost, formatUsd)}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

/**
 * Drill-down drawer: tasks behind a KPI signal OR a config version.
 * Driven by `target: DrillTarget | null` — null = closed.
 */
export function EvaluationTaskSheet({
  days,
  source,
  target,
  onClose,
}: {
  days: number;
  source: EvaluationSource;
  target: DrillTarget | null;
  onClose: () => void;
}) {
  return (
    <Sheet open={target != null} onOpenChange={(open) => !open && onClose()}>
      <SheetContent side="right" variant="island" className="sm:max-w-3xl">
        {target?.kind === "signal" && <SignalSheet days={days} source={source} signal={target.signal} />}
        {target?.kind === "version" && (
          <VersionSheet
            days={days}
            source={source}
            configHash={target.configHash}
            modelSlug={target.modelSlug}
            label={target.label}
          />
        )}
      </SheetContent>
    </Sheet>
  );
}
