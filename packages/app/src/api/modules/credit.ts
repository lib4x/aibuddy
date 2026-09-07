import type { CreditBalance, CreditHistoryPage, CreditSummary, Subscription, UsageSummary } from "@aibuddy/common";

import type { RequestFn } from "../request";

export function createCreditModule(request: RequestFn) {
  return {
    getBalance: () => request<CreditBalance>("/api/credits/balance"),

    getHistory: (page?: number, pageSize?: number) => {
      const qs = new URLSearchParams();
      if (page) qs.set("page", String(page));
      if (pageSize) qs.set("pageSize", String(pageSize));
      const query = qs.toString() ? `?${qs.toString()}` : "";
      return request<CreditHistoryPage>(`/api/credits/history${query}`);
    },

    getSubscription: () => request<Subscription>("/api/credits/subscription"),

    getSummary: () => request<CreditSummary>("/api/credits/summary"),

    getUsageSummary: (params?: { days?: number; tz?: string }) => {
      const qs = new URLSearchParams();
      if (params?.days) qs.set("days", String(params.days));
      if (params?.tz) qs.set("tz", params.tz);
      const query = qs.toString() ? `?${qs.toString()}` : "";
      return request<UsageSummary>(`/api/usage/summary${query}`);
    },
  };
}
