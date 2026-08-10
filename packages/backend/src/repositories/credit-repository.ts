import type { ModelTier } from "@aibuddy/common";

export interface CreditBalance {
  credits: number;
  periodStart: string;
  periodEnd: string | null;
}

export interface LedgerEntry {
  id: string;
  type: string;
  amount: number;
  balanceAfter: number;
  description: string | null;
  referenceId: string | null;
  createdAt: string;
}

export interface Subscription {
  id: string;
  tier: string;
  source: string;
  startedAt: string;
  expiresAt: string | null;
}

export interface CreditRepository {
  getBalance(userId: string): Promise<CreditBalance>;
  getHistory(userId: string, limit?: number): Promise<LedgerEntry[]>;
  getSubscription(userId: string): Promise<Subscription>;
  /** Get or create user tier. Handles expiration logic. */
  getUserTier(userId: string, defaultTier: ModelTier): Promise<ModelTier>;
  /** Pre-stream quota check */
  checkQuota(userId: string): Promise<{ credits: number }>;
  /**
   * Post-stream credit deduction.
   *
   * Idempotent: uses `referenceId = {taskId}:{messageId}` as a unique ledger key.
   * If a ledger entry with the same referenceId already exists, the call is a no-op.
   */
  consume(
    userId: string,
    taskId: string,
    messageId: string,
    totalTokens: number,
    creditRate?: number,
  ): Promise<{ creditsUsed: number; balanceAfter: number }>;
}
