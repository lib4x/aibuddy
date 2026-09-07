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

/** One page of ledger transactions plus the total row count (for page-based pagination). */
export interface CreditHistoryPage {
  items: CreditTransaction[];
  total: number;
}

export interface CreditQuotaCheck {
  allowed: boolean;
  remaining: number;
  strategy: OverageStrategy;
  monthlyCredits: number;
}

/**
 * Period consumption summary — sourced entirely from the credit ledger (the billing
 * source of truth), so it never drifts from what was actually charged. `consumed +
 * remaining` = credits available this period (the reconciling identity).
 */
export interface CreditSummary {
  /** Credits consumed within the current period (sum of `consume` ledger entries). */
  consumed: number;
  /** Current balance. */
  remaining: number;
  periodStart: string;
  periodEnd: string | null;
  /**
   * Consumed credits grouped by source this period (task / chat / team). Unattributed
   * rows collapse into `source: "other"`. Sums to `consumed` — the breakdown never omits.
   */
  bySource: Array<{ source: string; consumed: number }>;
}
