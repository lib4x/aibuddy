import { ArrowUpRight } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Button } from "@aibuddy/app/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@aibuddy/app/components/ui/card";
import { Skeleton } from "@aibuddy/app/components/ui/skeleton";
import { Tooltip, TooltipContent, TooltipTrigger } from "@aibuddy/app/components/ui/tooltip";
import type { AdminSchedulesQuery } from "@aibuddy/web-admin/contracts/admin.contract";
import { useAdminSchedules } from "@aibuddy/web-admin/hooks/use-admin";

export type ScheduleAlertKind = "stuck" | "failing" | "quota";
export const SCHEDULE_ALERT_FILTERS: Record<ScheduleAlertKind, AdminSchedulesQuery> = {
  stuck: { stuck: true },
  failing: { enabled: true, status: "failed" },
  quota: { enabled: true, status: "skipped_quota" },
};
const ALERTS = [
  { kind: "stuck", label: "overdue" },
  { kind: "failing", label: "failed" },
  { kind: "quota", label: "quota" },
] as const;

function AlertSummary({
  kind,
  label,
  active,
  onSelect,
}: {
  kind: ScheduleAlertKind;
  label: string;
  active: boolean;
  onSelect: (kind: ScheduleAlertKind) => void;
}) {
  const { t, i18n } = useTranslation("admin");
  const query = useAdminSchedules({ ...SCHEDULE_ALERT_FILTERS[kind], page: 1, pageSize: 1 }, active);
  const loading = query.isPending || query.isPlaceholderData;
  const hasData = query.data != null && !query.isPlaceholderData;
  return (
    <div className="relative">
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            disabled={!hasData}
            onClick={() => onSelect(kind)}
            aria-busy={query.isFetching}
            className="bg-muted/40 hover:bg-accent/50 focus-visible:ring-ring flex w-full items-center justify-between gap-3 rounded-md px-3 py-2.5 text-left transition-colors focus-visible:ring-2 focus-visible:outline-none disabled:cursor-default"
          >
            <span className="flex min-w-0 flex-1 items-center gap-2 text-sm">
              <span>{t("schedules.alerts." + label)}</span>
            </span>
            <span className="flex h-7 shrink-0 items-center text-xl font-semibold tabular-nums">
              {loading ? (
                <Skeleton className="h-6 w-10" />
              ) : hasData ? (
                query.data.total.toLocaleString(i18n.language)
              ) : (
                "—"
              )}
            </span>
            <ArrowUpRight className="text-muted-foreground size-4 shrink-0" />
          </button>
        </TooltipTrigger>
        <TooltipContent className="max-w-xs">{t("schedules.alerts." + label + "Help")}</TooltipContent>
      </Tooltip>
      {query.isError && !hasData && (
        <div className="bg-muted absolute inset-y-0 right-1 flex items-center">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => void query.refetch()}
            aria-label={t("schedules.overview.loadError") + " · " + t("schedules.overview.retry")}
          >
            {t("schedules.overview.retry")}
          </Button>
        </div>
      )}
    </div>
  );
}

export function ScheduleAlerts({ active, onSelect }: { active: boolean; onSelect: (kind: ScheduleAlertKind) => void }) {
  const { t } = useTranslation("admin");
  return (
    <Card className="gap-3 py-4">
      <CardHeader className="space-y-1 px-4">
        <CardTitle className="text-base">{t("schedules.alerts.title")}</CardTitle>
        <p className="text-muted-foreground text-xs">{t("schedules.alerts.scope")}</p>
      </CardHeader>
      <CardContent className="grid grid-cols-1 gap-2 px-4 sm:grid-cols-3">
        {ALERTS.map((alert) => (
          <AlertSummary key={alert.kind} {...alert} active={active} onSelect={onSelect} />
        ))}
      </CardContent>
    </Card>
  );
}
