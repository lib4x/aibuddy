import { eq, sql } from "drizzle-orm";

import { MODEL_TIERS, type ModelTier } from "@zapvol/common";
import type { CreditRepository } from "@zapvol/backend";

import type { Database } from "@/db";
import { creditBalance, creditLedger, userSubscription } from "@/db/schemas";
import { toBalance, toLedgerEntry, toSubscription } from "@/mappers/credit-mapper";

function asValidTier(value: string): ModelTier {
  if (MODEL_TIERS.includes(value as ModelTier)) return value as ModelTier;
  return "pro";
}

export function createCreditRepository(db: Database): CreditRepository {
  return {
    async getBalance(userId) {
      const row = await db.query.creditBalance.findFirst({
        where: eq(creditBalance.userId, userId),
      });

      if (!row) {
        return { credits: 0, periodStart: new Date().toISOString(), periodEnd: null };
      }

      return toBalance(row);
    },

    async getHistory(userId, limit = 50) {
      const rows = await db.query.creditLedger.findMany({
        where: eq(creditLedger.userId, userId),
        orderBy: (l, { desc }) => desc(l.createdAt),
        limit,
      });

      return rows.map(toLedgerEntry);
    },

    async getSubscription(userId) {
      const row = await db.query.userSubscription.findFirst({
        where: eq(userSubscription.userId, userId),
      });

      if (!row) {
        return { id: "", tier: "pro", source: "default", startedAt: new Date().toISOString(), expiresAt: null };
      }

      return toSubscription(row);
    },

    async getUserTier(userId, defaultTier = "pro" as ModelTier) {
      const row = await db.query.userSubscription.findFirst({
        where: eq(userSubscription.userId, userId),
      });

      if (!row) {
        await db
          .insert(userSubscription)
          .values({ userId, tier: defaultTier, source: "default" })
          .onConflictDoNothing({ target: userSubscription.userId });
        return defaultTier;
      }

      if (row.expiresAt && row.expiresAt < new Date()) {
        await db
          .update(userSubscription)
          .set({ tier: defaultTier, source: "default", expiresAt: null, updatedAt: new Date() })
          .where(eq(userSubscription.userId, userId));
        return defaultTier;
      }

      return asValidTier(row.tier);
    },

    async checkQuota(userId) {
      const row = await db.query.creditBalance.findFirst({
        where: eq(creditBalance.userId, userId),
      });

      return { credits: row?.credits ?? 0 };
    },

    async consume(userId, taskId, totalTokens, creditRate = 1000) {
      const creditsUsed = Math.ceil(totalTokens / creditRate);
      if (creditsUsed <= 0) return { creditsUsed: 0, balanceAfter: 0 };

      const [updated] = await db
        .insert(creditBalance)
        .values({ userId, credits: -creditsUsed })
        .onConflictDoUpdate({
          target: creditBalance.userId,
          set: {
            credits: sql`GREATEST(${creditBalance.credits} - ${creditsUsed}, 0)`,
            updatedAt: new Date(),
          },
        })
        .returning();

      const balanceAfter = updated?.credits ?? 0;

      await db.insert(creditLedger).values({
        userId,
        type: "consume",
        amount: -creditsUsed,
        balanceAfter,
        description: `Task execution: ${totalTokens} tokens`,
        referenceId: taskId,
      });

      return { creditsUsed, balanceAfter };
    },
  };
}
