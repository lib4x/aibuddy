import type { ModelTier } from "@aibuddy/common";

import { getLogger } from "@aibuddy/logger";
import type { CreditBalance, CreditRepository, LedgerEntry, Subscription } from "../repositories/credit-repository";

const log = getLogger("credit-service");

export interface CreditService {
  getBalance(userId: string): Promise<CreditBalance>;
  getHistory(userId: string, limit?: number): Promise<LedgerEntry[]>;
  getSubscription(userId: string): Promise<Subscription>;
  getUserTier(userId: string, defaultTier?: ModelTier): Promise<ModelTier>;
  checkQuota(userId: string): Promise<{ credits: number }>;
  consume(
    userId: string,
    taskId: string,
    messageId: string,
    totalTokens: number,
    creditRate?: number,
  ): Promise<{ creditsUsed: number; balanceAfter: number }>;
}

export function createCreditService(repo: CreditRepository): CreditService {
  return {
    async getBalance(userId: string): Promise<CreditBalance> {
      return repo.getBalance(userId);
    },

    async getHistory(userId: string, limit: number = 50): Promise<LedgerEntry[]> {
      return repo.getHistory(userId, limit);
    },

    async getSubscription(userId: string): Promise<Subscription> {
      return repo.getSubscription(userId);
    },

    async getUserTier(userId: string, defaultTier: ModelTier = "pro"): Promise<ModelTier> {
      return repo.getUserTier(userId, defaultTier);
    },

    async checkQuota(userId: string): Promise<{ credits: number }> {
      return repo.checkQuota(userId);
    },

    async consume(
      userId: string,
      taskId: string,
      messageId: string,
      totalTokens: number,
      creditRate?: number,
    ): Promise<{ creditsUsed: number; balanceAfter: number }> {
      const result = await repo.consume(userId, taskId, messageId, totalTokens, creditRate);
      log.info("credit.consumed", { userId, taskId, messageId, creditsUsed: result.creditsUsed });
      return result;
    },
  };
}
