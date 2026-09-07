import { and, eq, gte, sql } from "drizzle-orm";

import { MODEL_TIERS, type ModelTier } from "@aibuddy/common";
import type { CreditRepository } from "@aibuddy/core";

import type { Database } from "@/db";
import { creditBalance, creditLedger, userSubscription } from "@/db/schemas";
import { toBalance, toLedgerEntry, toSubscription } from "@/mappers/credit-mapper";

function asValidTier(value: string): ModelTier {
  if (MODEL_TIERS.includes(value as ModelTier)) return value as ModelTier;
  return "pro";
}

export function createCreditRepository(db: Database): CreditRepository {
  // Shared idempotent deduction — ledger-first insert (unique referenceId) wins the
  // race, then the balance clamps at 0. Both `consume` (token→credit) and
  // `consumeCredits` (pre-computed) go through here so the mechanics never drift.
  async function deduct(userId: string, referenceId: string, credits: number, description: string, source?: string) {
    if (credits <= 0) return { creditsUsed: 0, balanceAfter: 0 };

    const [inserted] = await db
      .insert(creditLedger)
      .values({ userId, type: "consume", amount: -credits, balanceAfter: 0, description, referenceId, source })
      .onConflictDoNothing()
      .returning();

    if (!inserted) {
      const existing = await db.query.creditLedger.findFirst({
        where: eq(creditLedger.referenceId, referenceId),
        columns: { amount: true, balanceAfter: true },
      });
      return { creditsUsed: Math.abs(existing?.amount ?? 0), balanceAfter: existing?.balanceAfter ?? 0 };
    }

    const [updated] = await db
      .insert(creditBalance)
      .values({ userId, credits: -credits })
      .onConflictDoUpdate({
        target: creditBalance.userId,
        set: { credits: sql`GREATEST(${creditBalance.credits} - ${credits}, 0)`, updatedAt: new Date() },
      })
      .returning();

    const balanceAfter = updated?.credits ?? 0;
    await db.update(creditLedger).set({ balanceAfter }).where(eq(creditLedger.id, inserted.id));
    return { creditsUsed: credits, balanceAfter };
  }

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

    async getHistory(userId, page = 1, pageSize = 20) {
      const where = eq(creditLedger.userId, userId);
      const [rows, [count]] = await Promise.all([
        db.query.creditLedger.findMany({
          where,
          orderBy: (l, { desc }) => [desc(l.createdAt), desc(l.id)],
          limit: pageSize,
          offset: (page - 1) * pageSize,
        }),
        db
          .select({ total: sql<string>`count(*)` })
          .from(creditLedger)
          .where(where),
      ]);
      return { items: rows.map(toLedgerEntry), total: Number(count?.total ?? 0) };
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

    async getSummary(userId) {
      const bal = await db.query.creditBalance.findFirst({ where: eq(creditBalance.userId, userId) });
      const periodStart = bal?.periodStart ?? new Date();
      const periodConsume = and(
        eq(creditLedger.userId, userId),
        eq(creditLedger.type, "consume"),
        gte(creditLedger.createdAt, periodStart),
      );

      // Consumed this period, and its breakdown by source — both summed in SQL over the
      // WHOLE ledger (never a truncated client list) so neither can omit. `bySource` groups
      // on coalesce(source,'other') so unattributed rows still count → the parts sum to the total.
      const [total] = await db
        .select({ consumed: sql<string>`coalesce(sum(abs(${creditLedger.amount})), 0)` })
        .from(creditLedger)
        .where(periodConsume);
      const grouped = await db
        .select({
          source: sql<string>`coalesce(${creditLedger.source}, 'other')`,
          consumed: sql<string>`sum(abs(${creditLedger.amount}))`,
        })
        .from(creditLedger)
        .where(periodConsume)
        .groupBy(sql`1`)
        .orderBy(sql`2 desc`);

      return {
        consumed: Number(total?.consumed ?? 0),
        remaining: bal?.credits ?? 0,
        periodStart: periodStart.toISOString(),
        periodEnd: bal?.periodEnd?.toISOString() ?? null,
        bySource: grouped.map((g) => ({ source: g.source, consumed: Number(g.consumed) })),
      };
    },

    async consume(userId, taskId, messageId, totalTokens, creditRate = 1000, source) {
      const credits = Math.ceil(totalTokens / creditRate);
      return deduct(userId, `${taskId}:${messageId}`, credits, `Task execution: ${totalTokens} tokens`, source);
    },

    async consumeCredits(userId, taskId, messageId, credits, description, source) {
      return deduct(userId, `${taskId}:${messageId}`, Math.max(0, Math.ceil(credits)), description, source);
    },
  };
}
