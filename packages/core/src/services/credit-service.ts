import type { CreditSummary, UserTier } from "@aibuddy/common";
import { AppError } from "@aibuddy/errors";
import { getLogger } from "@aibuddy/logger";

import type { CreditBalance, CreditRepository, LedgerEntry, Subscription } from "../repositories/credit-repository";

const log = getLogger("credit-service");

export interface CreditService {
  getBalance(userId: string): Promise<CreditBalance>;
  getHistory(userId: string, page?: number, pageSize?: number): Promise<{ items: LedgerEntry[]; total: number }>;
  getSubscription(userId: string): Promise<Subscription>;
  getUserTier(userId: string, defaultTier?: UserTier): Promise<UserTier>;
  checkQuota(userId: string): Promise<{ credits: number }>;
  /** Pre-run gate: throws `INSUFFICIENT_CREDITS` (402) when the (refilled) balance is exhausted. */
  assertQuota(userId: string): Promise<void>;
  getSummary(userId: string): Promise<CreditSummary>;
  consume(
    userId: string,
    taskId: string,
    messageId: string,
    totalTokens: number,
    creditRate?: number,
    source?: string,
  ): Promise<{ creditsUsed: number; balanceAfter: number }>;
  /** Deduct a pre-computed credit amount (cost-based billing). Idempotent per {taskId}:{messageId}. */
  consumeCredits(
    userId: string,
    taskId: string,
    messageId: string,
    credits: number,
    description: string,
    source?: string,
  ): Promise<{ creditsUsed: number; balanceAfter: number }>;
}

export function createCreditService(repo: CreditRepository): CreditService {
  return {
    async getBalance(userId: string): Promise<CreditBalance> {
      return repo.getBalance(userId);
    },

    async getHistory(
      userId: string,
      page?: number,
      pageSize?: number,
    ): Promise<{ items: LedgerEntry[]; total: number }> {
      return repo.getHistory(userId, page, pageSize);
    },

    async getSubscription(userId: string): Promise<Subscription> {
      return repo.getSubscription(userId);
    },

    async getUserTier(userId: string, defaultTier: UserTier = "free"): Promise<UserTier> {
      return repo.getUserTier(userId, defaultTier);
    },

    async checkQuota(userId: string): Promise<{ credits: number }> {
      return repo.checkQuota(userId);
    },

    async assertQuota(userId: string): Promise<void> {
      const { credits } = await repo.checkQuota(userId);
      if (credits <= 0) {
        throw AppError.insufficientCredits("You've used up your credits. They'll refill next period.");
      }
    },

    async getSummary(userId: string): Promise<CreditSummary> {
      return repo.getSummary(userId);
    },

    async consume(
      userId: string,
      taskId: string,
      messageId: string,
      totalTokens: number,
      creditRate?: number,
      source?: string,
    ): Promise<{ creditsUsed: number; balanceAfter: number }> {
      const result = await repo.consume(userId, taskId, messageId, totalTokens, creditRate, source);
      log.info("credit.consumed", { userId, taskId, messageId, creditsUsed: result.creditsUsed });
      return result;
    },

    async consumeCredits(
      userId: string,
      taskId: string,
      messageId: string,
      credits: number,
      description: string,
      source?: string,
    ): Promise<{ creditsUsed: number; balanceAfter: number }> {
      const result = await repo.consumeCredits(userId, taskId, messageId, credits, description, source);
      log.info("credit.consumed_cost", { userId, taskId, messageId, creditsUsed: result.creditsUsed });
      return result;
    },
  };
}
