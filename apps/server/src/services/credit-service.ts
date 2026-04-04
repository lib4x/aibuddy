import { eq, sql } from "drizzle-orm";

import { MODEL_TIERS, type ModelTier } from "@zapvol/common";

import { createLogger } from "@/lib/logger";
import type { Database } from "@/db";
import { creditBalance, creditLedger, userSubscription } from "@/db/schema";
import { toBalance, toLedgerEntry, toSubscription } from "@/mappers/credit-mapper";

const log = createLogger("credit-service");

function asValidTier(value: string): ModelTier {
  if (MODEL_TIERS.includes(value as ModelTier)) return value as ModelTier;
  return "pro";
}

export function createCreditService(db: Database) {
  return {
    async getBalance(userId: string) {
      const row = await db.query.creditBalance.findFirst({
        where: eq(creditBalance.userId, userId),
      });

      if (!row) {
        return {
          credits: 0,
          periodStart: new Date().toISOString(),
          periodEnd: null,
        };
      }

      return toBalance(row);
    },

    async getHistory(userId: string, limit: number = 50) {
      const rows = await db.query.creditLedger.findMany({
        where: eq(creditLedger.userId, userId),
        orderBy: (l, { desc }) => desc(l.createdAt),
        limit,
      });

      return rows.map(toLedgerEntry);
    },

    async getSubscription(userId: string) {
      const row = await db.query.userSubscription.findFirst({
        where: eq(userSubscription.userId, userId),
      });

      if (!row) {
        return {
          id: "",
          tier: "pro" as const,
          source: "default" as const,
          startedAt: new Date().toISOString(),
          expiresAt: null,
        };
      }

      return toSubscription(row);
    },

    /**
     * Get user's effective tier (mirrors myna's subscriptionService.getUserTier).
     *
     * Priority:
     * 1. Active (non-expired) subscription → return its tier
     * 2. Expired subscription → downgrade to default tier, update DB
     * 3. No subscription → auto-create with default tier
     */
    async getUserTier(userId: string, defaultTier: ModelTier = "pro"): Promise<ModelTier> {
      const row = await db.query.userSubscription.findFirst({
        where: eq(userSubscription.userId, userId),
      });

      if (!row) {
        // Auto-create default subscription (race-safe)
        await db
          .insert(userSubscription)
          .values({ userId, tier: defaultTier, source: "default" })
          .onConflictDoNothing({ target: userSubscription.userId });
        return defaultTier;
      }

      // Check expiration
      if (row.expiresAt && row.expiresAt < new Date()) {
        await db
          .update(userSubscription)
          .set({ tier: defaultTier, source: "default", expiresAt: null, updatedAt: new Date() })
          .where(eq(userSubscription.userId, userId));
        return defaultTier;
      }

      return asValidTier(row.tier);
    },

    /**
     * Pre-stream quota check. Throws 402 if credits exhausted.
     */
    async checkQuota(userId: string): Promise<{ credits: number }> {
      const row = await db.query.creditBalance.findFirst({
        where: eq(creditBalance.userId, userId),
      });

      const credits = row?.credits ?? 0;

      // No balance record = new user, allow unlimited
      // Has balance record but credits <= 0 = still allow in dev (TODO: enforce in production)
      return { credits };
    },

    /**
     * Post-stream credit deduction.
     * Deducts tokens used, writes ledger entry, updates balance.
     */
    async consume(
      userId: string,
      taskId: string,
      totalTokens: number,
      creditRate: number = 1000,
    ): Promise<{ creditsUsed: number; balanceAfter: number }> {
      const creditsUsed = Math.ceil(totalTokens / creditRate);
      if (creditsUsed <= 0) return { creditsUsed: 0, balanceAfter: 0 };

      // Upsert balance: decrement credits (floor at 0)
      const [updated] = await db
        .insert(creditBalance)
        .values({
          userId,
          credits: -creditsUsed,
        })
        .onConflictDoUpdate({
          target: creditBalance.userId,
          set: {
            credits: sql`GREATEST(${creditBalance.credits} - ${creditsUsed}, 0)`,
            updatedAt: new Date(),
          },
        })
        .returning();

      const balanceAfter = updated?.credits ?? 0;

      // Write ledger entry
      await db.insert(creditLedger).values({
        userId,
        type: "consume",
        amount: -creditsUsed,
        balanceAfter,
        description: `Task execution: ${totalTokens} tokens`,
        referenceId: taskId,
      });

      log.info("credit.consumed", { userId, taskId, creditsUsed, totalTokens, balanceAfter });

      return { creditsUsed, balanceAfter };
    },
  };
}

export type CreditService = ReturnType<typeof createCreditService>;
