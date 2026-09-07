import type { CreditSummary, ModelTier } from "@aibuddy/common";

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
  /** Page of ledger entries (newest-first) + the total row count, for page-based pagination. */
  getHistory(userId: string, page?: number, pageSize?: number): Promise<{ items: LedgerEntry[]; total: number }>;
  getSubscription(userId: string): Promise<Subscription>;
  /** Get or create user tier. Handles expiration logic. */
  getUserTier(userId: string, defaultTier: ModelTier): Promise<ModelTier>;
  /** Pre-stream quota check */
  checkQuota(userId: string): Promise<{ credits: number }>;
  /** Period consumption summary from the ledger (consumed + current remaining). */
  getSummary(userId: string): Promise<CreditSummary>;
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
    source?: string,
  ): Promise<{ creditsUsed: number; balanceAfter: number }>;
  /**
   * Deduct a PRE-COMPUTED credit amount (cost-based billing). Same idempotency
   * contract as `consume` (referenceId = `{taskId}:{messageId}`); `description` is
   * stored on the ledger entry. Aggregate + round the whole turn before calling.
   */
  consumeCredits(
    userId: string,
    taskId: string,
    messageId: string,
    credits: number,
    description: string,
    source?: string,
  ): Promise<{ creditsUsed: number; balanceAfter: number }>;
}
