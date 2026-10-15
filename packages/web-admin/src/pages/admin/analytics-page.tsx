import { useState } from "react";

import { Calendar } from "lucide-react";
import { useTranslation } from "react-i18next";

import { NavPanelHeader } from "@aibuddy/app/components/layout/nav-panel-header";
import { PageBreadcrumb } from "@aibuddy/app/components/layout/page-breadcrumb";
import { ScrollAreaShadow } from "@aibuddy/app/components/ui/scroll-area-shadow";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@aibuddy/app/components/ui/select";
import type { AdminAnalyticsPeriod } from "@aibuddy/web-admin/contracts/admin.contract";
import {
  useAnalyticsAgentUsage,
  useAnalyticsDailyTrend,
  useAnalyticsModelDistribution,
  useAnalyticsSummary,
  useAnalyticsTokenTrend,
  useAnalyticsTopUsers,
} from "@aibuddy/web-admin/hooks/use-admin-analytics";

import { ReportsAgentUsage } from "./components/reports-agent-usage";
import { ReportsDailyTrend } from "./components/reports-daily-trend";
import { ReportsModelDistribution } from "./components/reports-model-distribution";
import { ReportsSummaryCards } from "./components/reports-summary-cards";
import { ReportsTokenChart } from "./components/reports-token-chart";
import { ReportsTopUsers } from "./components/reports-top-users";
import type { ModelDistribution } from "./reports-data";

const CHART_COLORS = [
  "var(--color-chart-1)",
  "var(--color-chart-2)",
  "var(--color-chart-3)",
  "var(--color-chart-4)",
  "var(--color-chart-5)",
];

const PERIODS: AdminAnalyticsPeriod[] = ["today", "7d", "30d"];

export function AnalyticsPage() {
  const { t } = useTranslation("admin");
  const [period, setPeriod] = useState<AdminAnalyticsPeriod>("today");

  const summary = useAnalyticsSummary(period);
  const tokenTrend = useAnalyticsTokenTrend(period);
  const modelDist = useAnalyticsModelDistribution(period);
  const topUsers = useAnalyticsTopUsers(period);
  const dailyTrend = useAnalyticsDailyTrend(period);
  const agentUsage = useAnalyticsAgentUsage(period);

  const modelDistWithColors: ModelDistribution[] = (modelDist.data ?? []).map((item, i) => ({
    ...item,
    color: CHART_COLORS[i % CHART_COLORS.length],
  }));

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      <NavPanelHeader
        left={
          <PageBreadcrumb
            items={[{ label: t("sidebar.title"), href: "/admin/users" }, { label: t("sidebar.analytics") }]}
          />
        }
        right={
          <Select value={period} onValueChange={(v) => setPeriod(v as AdminAnalyticsPeriod)}>
            <SelectTrigger className="h-8 w-36 text-sm">
              <Calendar className="mr-1.5 size-3.5 shrink-0" />
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {PERIODS.map((p) => (
                <SelectItem key={p} value={p}>
                  {t(`reports.period.${p}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        }
      />
      <ScrollAreaShadow className="flex-1">
        <div className="space-y-5 px-4 pt-0 pb-2">
          <ReportsSummaryCards data={summary.data ?? null} />
          <ReportsTokenChart data={tokenTrend.data ?? []} />
          <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-2">
            <ReportsModelDistribution data={modelDistWithColors} />
            <ReportsDailyTrend data={dailyTrend.data ?? []} />
          </div>
          <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-2">
            <ReportsTopUsers data={topUsers.data ?? []} />
            <ReportsAgentUsage data={agentUsage.data ?? []} />
          </div>
        </div>
      </ScrollAreaShadow>
    </div>
  );
}
