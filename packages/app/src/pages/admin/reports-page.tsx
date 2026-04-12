import { Icon } from "@iconify/react";
import { useTranslation } from "react-i18next";

import { Island } from "@/components/layout/island";
import { NavPanelHeader } from "@/components/layout/nav-panel-header";
import { PageBreadcrumb } from "@/components/layout/page-breadcrumb";
import { ScrollAreaShadow } from "@/components/ui/scroll-area-shadow";

import { ReportsAgentUsage } from "./components/reports-agent-usage";
import { ReportsDailyTrend } from "./components/reports-daily-trend";
import { ReportsModelDistribution } from "./components/reports-model-distribution";
import { ReportsSummaryCards } from "./components/reports-summary-cards";
import { ReportsTokenChart } from "./components/reports-token-chart";
import { ReportsTopUsers } from "./components/reports-top-users";
import {
  mockAgentUsage,
  mockDailyTrend,
  mockHourlyTokens,
  mockModelDistribution,
  mockSummary,
  mockTopUsers,
} from "./reports-data";

export function ReportsPage() {
  const { t } = useTranslation("admin");

  return (
    <Island className="flex flex-1 flex-col">
      <NavPanelHeader
        left={
          <PageBreadcrumb
            items={[{ label: t("sidebar.title"), href: "/admin/users" }, { label: t("sidebar.reports") }]}
          />
        }
        right={
          <div className="bg-muted text-muted-foreground flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm">
            <Icon icon="mdi:calendar-outline" className="size-4" />
            <span>{t("reports.today")}</span>
          </div>
        }
      />
      <ScrollAreaShadow className="flex-1">
        <div className="mx-auto max-w-6xl space-y-5 p-6 pb-8">
          {/* Summary cards */}
          <ReportsSummaryCards data={mockSummary} />

          {/* Token usage trend (full width) */}
          <ReportsTokenChart data={mockHourlyTokens} />

          {/* Model distribution + Daily trend */}
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            <ReportsModelDistribution data={mockModelDistribution} />
            <ReportsDailyTrend data={mockDailyTrend} />
          </div>

          {/* Top users + Agent usage */}
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            <ReportsTopUsers data={mockTopUsers} />
            <ReportsAgentUsage data={mockAgentUsage} />
          </div>
        </div>
      </ScrollAreaShadow>
    </Island>
  );
}
