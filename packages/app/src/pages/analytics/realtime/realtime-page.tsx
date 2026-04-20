import { useState } from "react";
import { useTranslation } from "react-i18next";

import { cn } from "@/lib/utils";
import { Island } from "@/components/layout/island";
import { NavPanelHeader } from "@/components/layout/nav-panel-header";
import { ScrollAreaShadow } from "@/components/ui/scroll-area-shadow";

import { ActivityFeed } from "./components/activity-feed";
import { KpiTile } from "./components/kpi-tile";
import { ModelDonut } from "./components/model-donut";
import { RunningTasksTable } from "./components/running-tasks-table";
import { ThroughputChart } from "./components/throughput-chart";
import { TierBar } from "./components/tier-bar";
import { ToolMixChart } from "./components/tool-mix-chart";
import type { ConnectionStatus, TimeWindow } from "./data";
import { realtimeKpis } from "./data";

const TIME_WINDOWS: TimeWindow[] = ["5m", "15m", "1h"];

const STATUS_DOT: Record<ConnectionStatus, string> = {
  live: "bg-emerald-500",
  reconnecting: "bg-amber-500",
  offline: "bg-rose-500",
};

export function RealtimePage() {
  const { t } = useTranslation("analytics");
  const [range, setRange] = useState<TimeWindow>("15m");
  const status: ConnectionStatus = "live";

  return (
    <Island className="flex flex-1 flex-col">
      <NavPanelHeader
        left={
          <div>
            <h1 className="text-foreground text-sm font-semibold">{t("realtime.title")}</h1>
            <p className="text-muted-foreground text-xs">{t("realtime.subtitle")}</p>
          </div>
        }
        right={
          <div className="flex items-center gap-3">
            <div className="bg-muted flex rounded-lg p-0.5">
              {TIME_WINDOWS.map((key) => (
                <button
                  key={key}
                  onClick={() => setRange(key)}
                  className={cn(
                    "cursor-pointer rounded-md px-2.5 py-1 text-xs font-medium transition-all",
                    range === key
                      ? "bg-background text-foreground shadow-sm"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {t(`realtime.timeWindow.last${key}`)}
                </button>
              ))}
            </div>
            <div className="border-border text-muted-foreground flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs">
              <span className="relative flex size-2">
                <span
                  className={cn(
                    "absolute inline-flex size-full rounded-full opacity-60 motion-reduce:animate-none",
                    status === "live" ? "animate-ping" : "",
                    STATUS_DOT[status],
                  )}
                />
                <span className={cn("relative inline-flex size-2 rounded-full", STATUS_DOT[status])} />
              </span>
              <span>{t(`realtime.connection.${status}`)}</span>
            </div>
          </div>
        }
      />
      <ScrollAreaShadow orientation="vertical" scrollBarSize={6} className="flex-1">
        <div className="space-y-5 p-6 pb-8">
          <div className="grid grid-cols-12 gap-5">
            {realtimeKpis.map((kpi) => (
              <KpiTile key={kpi.id} datum={kpi} />
            ))}
          </div>
          <div className="grid grid-cols-12 gap-5">
            <ThroughputChart />
            <ActivityFeed />
          </div>
          <div className="grid grid-cols-12 gap-5">
            <ToolMixChart />
            <ModelDonut />
            <TierBar />
          </div>
          <div className="grid grid-cols-12 gap-5">
            <RunningTasksTable />
          </div>
        </div>
      </ScrollAreaShadow>
    </Island>
  );
}
