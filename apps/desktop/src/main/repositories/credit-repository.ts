import type { ModelTier } from "@aibuddy/common";
import type { CreditRepository } from "@aibuddy/backend";

/**
 * Desktop credit repository — stub implementation.
 * Desktop is local-first with BYOK; no credit system needed.
 * Returns sensible defaults for all operations.
 */
export function createCreditRepository(): CreditRepository {
  return {
    async getBalance() {
      return { credits: 0, periodStart: new Date().toISOString(), periodEnd: null };
    },

    async getHistory() {
      return [];
    },

    async getSubscription() {
      return {
        id: "desktop",
        tier: "pro",
        source: "local",
        startedAt: new Date().toISOString(),
        expiresAt: null,
      };
    },

    async getUserTier(_userId: string, _defaultTier: ModelTier) {
      return "pro" as ModelTier; // Desktop defaults to "pro" tier
    },

    async checkQuota() {
      return { credits: Infinity };
    },

    async consume() {
      return { creditsUsed: 0, balanceAfter: 0 };
    },
  };
}
