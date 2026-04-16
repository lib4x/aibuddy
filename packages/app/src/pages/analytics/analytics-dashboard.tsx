import { Icon } from "@iconify/react";
import { useTranslation } from "react-i18next";

import { Island } from "@/components/layout/island";
import { NavPanelHeader } from "@/components/layout/nav-panel-header";
import { ScrollAreaShadow } from "@/components/ui/scroll-area-shadow";

import { ActivityTimeline } from "./components/activity-timeline";
import { BandwidthReport } from "./components/bandwidth-report";
import { OverviewSection } from "./components/overview-section";
import { ProjectsStatus } from "./components/projects-status";
import { SatisfactionCard } from "./components/satisfaction-card";
import { StatisticsCards } from "./components/statistics-cards";
import { TopSellers } from "./components/top-sellers";

export function AnalyticsDashboard() {
  const { t } = useTranslation("analytics");

  return (
    <Island className="flex flex-1 flex-col">
      <NavPanelHeader
        left={
          <div>
            <h1 className="text-foreground text-sm font-semibold">{t("dashboard.title")}</h1>
            <p className="text-muted-foreground text-xs">{t("dashboard.subtitle")}</p>
          </div>
        }
        right={
          <div className="bg-muted text-muted-foreground flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm">
            <Icon icon="mdi:calendar-outline" className="size-4" />
            <span>{t("dashboard.last30Days")}</span>
          </div>
        }
      />
      <ScrollAreaShadow orientation="vertical" scrollBarSize={6} className="flex-1">
        <div className="space-y-5 p-6 pb-8">
          <div className="grid grid-cols-12 gap-5">
            <OverviewSection />
            <StatisticsCards />
          </div>
          <div className="grid grid-cols-12 gap-5">
            <ProjectsStatus />
            <SatisfactionCard />
          </div>
          <TopSellers />
          <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
            <BandwidthReport />
            <ActivityTimeline />
          </div>
        </div>
      </ScrollAreaShadow>
    </Island>
  );
}
