import { useQuery } from "@tanstack/react-query";

import type { AdminAnalyticsPeriod } from "@aibuddy/web-admin/contracts/admin.contract";

import { useAdminClient } from "@aibuddy/web-admin/context/admin-clients";

export function useAnalyticsSummary(period: AdminAnalyticsPeriod) {
  const admin = useAdminClient();
  return useQuery({
    queryKey: ["admin", "analytics", "summary", period],
    queryFn: () => admin.getAnalyticsSummary(period),
    placeholderData: (prev) => prev,
  });
}

export function useAnalyticsTokenTrend(period: AdminAnalyticsPeriod) {
  const admin = useAdminClient();
  return useQuery({
    queryKey: ["admin", "analytics", "token-trend", period],
    queryFn: () => admin.getAnalyticsTokenTrend(period),
    placeholderData: (prev) => prev,
  });
}

export function useAnalyticsModelDistribution(period: AdminAnalyticsPeriod) {
  const admin = useAdminClient();
  return useQuery({
    queryKey: ["admin", "analytics", "model-distribution", period],
    queryFn: () => admin.getAnalyticsModelDistribution(period),
    placeholderData: (prev) => prev,
  });
}

export function useAnalyticsTopUsers(period: AdminAnalyticsPeriod) {
  const admin = useAdminClient();
  return useQuery({
    queryKey: ["admin", "analytics", "top-users", period],
    queryFn: () => admin.getAnalyticsTopUsers(period),
    placeholderData: (prev) => prev,
  });
}

export function useAnalyticsDailyTrend(period: AdminAnalyticsPeriod) {
  const admin = useAdminClient();
  return useQuery({
    queryKey: ["admin", "analytics", "daily-trend", period],
    queryFn: () => admin.getAnalyticsDailyTrend(period),
    placeholderData: (prev) => prev,
  });
}

export function useAnalyticsAgentUsage(period: AdminAnalyticsPeriod) {
  const admin = useAdminClient();
  return useQuery({
    queryKey: ["admin", "analytics", "agent-usage", period],
    queryFn: () => admin.getAnalyticsAgentUsage(period),
    placeholderData: (prev) => prev,
  });
}
