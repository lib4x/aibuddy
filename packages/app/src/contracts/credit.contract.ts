import type { CreditBalance, CreditTransaction, Subscription } from "@aibuddy/common";

export interface CreditClient {
  getBalance(): Promise<CreditBalance>;
  getHistory(limit?: number): Promise<CreditTransaction[]>;
  getSubscription(): Promise<Subscription>;
}
