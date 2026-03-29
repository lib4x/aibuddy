import type { CreditBalance, CreditTransaction, Subscription } from "@zapvol/common";

export interface CreditService {
  getBalance(): Promise<CreditBalance>;
  getHistory(limit?: number): Promise<CreditTransaction[]>;
  getSubscription(): Promise<Subscription>;
}
