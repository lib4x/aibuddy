import { Icon } from "@iconify/react";
import { useTranslation } from "react-i18next";

import { NavPanelHeader } from "@aibuddy/app/components/layout/nav-panel-header";
import { PageBreadcrumb } from "@aibuddy/app/components/layout/page-breadcrumb";
import { ScrollAreaShadow } from "@aibuddy/app/components/ui/scroll-area-shadow";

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

export function AnalyticsPage() {
  const { t } = useTranslation("admin");

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      <NavPanelHeader
        left={
          <PageBreadcrumb
            items={[{ label: t("sidebar.title"), href: "/admin/users" }, { label: t("sidebar.analytics") }]}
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
        <div className="space-y-5 px-4 pt-0 pb-2">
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
    </div>
  );
}
