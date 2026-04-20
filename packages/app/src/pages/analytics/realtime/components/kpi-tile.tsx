import { Icon } from "@iconify/react";
import { useTranslation } from "react-i18next";

import { cn } from "@/lib/utils";
import { Card } from "@/components/ui/card";

import type { KpiDatum } from "../data";

export function KpiTile({ datum }: { datum: KpiDatum }) {
  const { t } = useTranslation("analytics");
  const isUp = datum.deltaPct >= 0;

  return (
    <div className="col-span-12 sm:col-span-6 lg:col-span-3">
      <Card className="h-full p-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-muted-foreground truncate text-xs">{t(`realtime.kpi.${datum.id}`)}</p>
            <p className="text-foreground mt-1 text-3xl leading-tight font-semibold tabular-nums">{datum.value}</p>
          </div>
          <div className={cn("flex size-10 shrink-0 items-center justify-center rounded-lg", datum.accentBg)}>
            <Icon icon={datum.icon} className={cn("size-5", datum.accent)} />
          </div>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs">
          <span
            className={cn(
              "inline-flex shrink-0 items-center gap-0.5 rounded-full px-1.5 py-0.5 font-medium",
              isUp ? "bg-emerald-500/10 text-emerald-600" : "bg-rose-500/10 text-rose-600",
            )}
          >
            <Icon icon={isUp ? "mdi:arrow-up" : "mdi:arrow-down"} className="size-3.5" />
            {Math.abs(datum.deltaPct).toFixed(1)}%
          </span>
          <span className="text-muted-foreground min-w-0 truncate">{t("realtime.kpi.vsPrevious")}</span>
        </div>
      </Card>
    </div>
  );
}
