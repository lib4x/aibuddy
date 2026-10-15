import { Icon } from "@iconify/react";
import { useTranslation } from "react-i18next";

import { cn } from "@aibuddy/app/lib/utils";

import type { ReportSummary } from "../reports-data";

function formatNumber(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(n);
}

const CARDS = [
  {
    key: "totalTasks" as const,
    deltaKey: "totalTasksDelta" as const,
    icon: "mdi:file-document-outline",
    color: "text-blue-500",
    bg: "bg-blue-500/10",
  },
  {
    key: "activeUsers" as const,
    deltaKey: "activeUsersDelta" as const,
    icon: "mdi:account-group-outline",
    color: "text-emerald-500",
    bg: "bg-emerald-500/10",
  },
  {
    key: "totalTokens" as const,
    deltaKey: "totalTokensDelta" as const,
    icon: "mdi:lightning-bolt-outline",
    color: "text-amber-500",
    bg: "bg-amber-500/10",
  },
  {
    key: "avgTokensPerTask" as const,
    deltaKey: "avgTokensPerTaskDelta" as const,
    icon: "mdi:chart-bar",
    color: "text-violet-500",
    bg: "bg-violet-500/10",
  },
];

export function ReportsSummaryCards({ data }: { data: ReportSummary | null }) {
  const { t } = useTranslation("admin");

  return (
    <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
      {CARDS.map((card) => {
        const value = data?.[card.key] ?? 0;
        const delta = data?.[card.deltaKey] ?? 0;
        const isPositive = delta >= 0;

        return (
          <div key={card.key} className="border-border flex items-center gap-3 rounded-xl border p-4">
            <div className={cn("flex size-10 shrink-0 items-center justify-center rounded-md", card.bg)}>
              <Icon icon={card.icon} className={cn("size-5", card.color)} />
            </div>
            <div className="min-w-0">
              <p className="text-foreground text-lg leading-tight font-semibold">
                {data ? formatNumber(value) : <span className="bg-muted inline-block h-5 w-12 animate-pulse rounded" />}
              </p>
              <p className="text-muted-foreground text-xs">{t(`reports.${card.key}`)}</p>
              {data && (
                <div className="mt-0.5 flex items-center gap-0.5">
                  <Icon
                    icon={isPositive ? "mdi:arrow-up" : "mdi:arrow-down"}
                    className={cn("size-3", isPositive ? "text-emerald-500" : "text-rose-500")}
                  />
                  <span className={cn("text-xs", isPositive ? "text-emerald-500" : "text-rose-500")}>
                    {Math.abs(delta)}%
                  </span>
                </div>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
