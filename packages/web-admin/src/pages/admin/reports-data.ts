// Type definitions for admin analytics report components.
// Real data is fetched from /api/admin/analytics/* via use-admin-analytics hooks.

export type { AdminAnalyticsSummary as ReportSummary } from "@aibuddy/web-admin/contracts/admin.contract";
export type { AdminAnalyticsTokenPoint as HourlyTokenUsage } from "@aibuddy/web-admin/contracts/admin.contract";
export type { AdminAnalyticsTopUser as TopUser } from "@aibuddy/web-admin/contracts/admin.contract";
export type { AdminAnalyticsDailyTrend as DailyTaskTrend } from "@aibuddy/web-admin/contracts/admin.contract";
export type { AdminAnalyticsAgentUsage as AgentTypeUsage } from "@aibuddy/web-admin/contracts/admin.contract";

/** ModelDistribution adds a UI-only color field (assigned by index in the page). */
export interface ModelDistribution {
  model: string;
  tokens: number;
  tasks: number;
  color: string;
}
