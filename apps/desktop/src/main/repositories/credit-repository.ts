import type { ModelTier } from "@aibuddy/common";
import type { CreditRepository } from "@aibuddy/core";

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
      return { items: [], total: 0 };
    },

    async getSubscription() {
      return {
        id: "desktop",
        tier: "ultra",
        source: "local",
        startedAt: new Date().toISOString(),
        expiresAt: null,
      };
    },

    async getUserTier(_userId: string, _defaultTier: ModelTier) {
      // Desktop is BYOK + single-user — full ("ultra") access, no tiering.
      return "ultra" as ModelTier;
    },

    async checkQuota() {
      return { credits: Infinity };
    },

    async getSummary() {
      return { consumed: 0, remaining: 0, periodStart: new Date().toISOString(), periodEnd: null, bySource: [] };
    },

    async consume() {
      return { creditsUsed: 0, balanceAfter: 0 };
    },

    async consumeCredits() {
      return { creditsUsed: 0, balanceAfter: 0 };
    },
  };
}
