import type { CreditBalance, CreditTransaction, Subscription } from "@aibuddy/common";

import type { RequestFn } from "../request";

export function createCreditModule(request: RequestFn) {
  return {
    getBalance: () => request<CreditBalance>("/api/credits/balance"),

    getHistory: (limit?: number) => {
      const query = limit ? `?limit=${limit}` : "";
      return request<CreditTransaction[]>(`/api/credits/history${query}`);
    },

    getSubscription: () => request<Subscription>("/api/credits/subscription"),
  };
}
