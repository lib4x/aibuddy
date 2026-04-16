import type { ModelTier } from "@zapvol/common";

import type { Logger } from "../logger";
import { noopLogger } from "../logger";
import type { CreditBalance, CreditRepository, LedgerEntry, Subscription } from "../repositories/credit-repository";

export function createCreditService(repo: CreditRepository, log: Logger = noopLogger) {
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

export type CreditServiceInstance = ReturnType<typeof createCreditService>;
