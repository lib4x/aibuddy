import type { CreditBalance, CreditHistoryPage, CreditSummary, Subscription, UsageSummary } from "@aibuddy/common";

export interface CreditClient {
  getBalance(): Promise<CreditBalance>;
  getHistory(page?: number, pageSize?: number): Promise<CreditHistoryPage>;
  getSubscription(): Promise<Subscription>;
  /** Period consumption summary (consumed + remaining) from the credit ledger. */
  getSummary(): Promise<CreditSummary>;
  /** Model-usage summary (heatmap + stats) for the current user. */
  getUsageSummary(params?: { days?: number; tz?: string }): Promise<UsageSummary>;
}
