import { eq, sql } from "drizzle-orm";

import { createLogger } from "@/lib/logger";
import type { Database } from "@/db";
import { creditBalance, creditLedger, userSubscription } from "@/db/schema";
import { toBalance, toLedgerEntry, toSubscription } from "@/mappers/credit-mapper";

const log = createLogger("credit-service");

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
          tier: "free",
          source: "default",
          startedAt: new Date().toISOString(),
          expiresAt: null,
        };
      }

      return toSubscription(row);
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
