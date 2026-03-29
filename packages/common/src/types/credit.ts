/**
 * Credits 计费相关类型
 */

export type CreditTransactionType = "grant" | "consume" | "reset" | "adjust";
export type OverageStrategy = "block" | "overage_limit" | "allow";

export interface CreditBalance {
  credits: number;
  periodStart: string;
  periodEnd: string;
}

export interface CreditTransaction {
  id: string;
  type: CreditTransactionType;
  amount: number;
  balanceAfter: number;
  description: string;
  referenceId: string | null;
  createdAt: string;
}

export interface CreditQuotaCheck {
  allowed: boolean;
  remaining: number;
  strategy: OverageStrategy;
  monthlyCredits: number;
}
