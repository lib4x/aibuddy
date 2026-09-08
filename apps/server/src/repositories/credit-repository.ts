import { and, eq, gte, lt, sql } from "drizzle-orm";

import { USER_TIERS, type UserTier } from "@aibuddy/common";
import type { CreditRepository } from "@aibuddy/core";

import type { Database } from "@/db";
import { creditBalance, creditLedger, tierConfig, userSubscription } from "@/db/schemas";
import { toBalance, toLedgerEntry, toSubscription } from "@/mappers/credit-mapper";

function asValidTier(value: string): UserTier {
  if (USER_TIERS.includes(value as UserTier)) return value as UserTier;
  return "free";
}

/**
 * The current refill window for a cadence, in UTC. `daily` → the calendar day; anything else
 * (`monthly`) → the calendar month. A balance whose `periodStart` predates this window is due
 * for a reset to the tier's allotment.
 */
function currentPeriod(refillPeriod: string, now: Date): { start: Date; end: Date } {
  const y = now.getUTCFullYear();
  const m = now.getUTCMonth();
  if (refillPeriod === "daily") {
    const start = new Date(Date.UTC(y, m, now.getUTCDate()));
    const end = new Date(Date.UTC(y, m, now.getUTCDate() + 1));
    return { start, end };
  }
  return { start: new Date(Date.UTC(y, m, 1)), end: new Date(Date.UTC(y, m + 1, 1)) };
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

  /** The user's current tier's credit allotment + refill cadence (missing subscription ⇒ free). */
  async function tierAllotment(userId: string): Promise<{ allotment: number; refillPeriod: string }> {
    const sub = await db.query.userSubscription.findFirst({ where: eq(userSubscription.userId, userId) });
    const active = sub && !(sub.expiresAt && sub.expiresAt < new Date());
    const tier = active ? asValidTier(sub.tier) : "free";
    const cfg = await db.query.tierConfig.findFirst({ where: eq(tierConfig.tier, tier) });
    return { allotment: cfg?.monthlyCredits ?? 0, refillPeriod: cfg?.refillPeriod ?? "monthly" };
  }

  /**
   * Lazy period refill — the single grant path (no cron, no signup hook). On any quota read:
   * a brand-new user (no balance row) is granted their tier allotment; an existing balance whose
   * period has rolled (day for free, month for paid) is reset to the allotment. Returns the
   * up-to-date credit count. Idempotent + race-safe: the reset is guarded on `periodStart`.
   */
  async function refillIfDue(userId: string): Promise<number> {
    const { allotment, refillPeriod } = await tierAllotment(userId);
    const { start, end } = currentPeriod(refillPeriod, new Date());
    const row = await db.query.creditBalance.findFirst({ where: eq(creditBalance.userId, userId) });

    if (!row) {
      await db
        .insert(creditBalance)
        .values({ userId, credits: allotment, periodStart: start, periodEnd: end })
        .onConflictDoNothing({ target: creditBalance.userId });
      return allotment;
    }

    if (row.periodStart < start) {
      await db
        .update(creditBalance)
        .set({ credits: allotment, periodStart: start, periodEnd: end, updatedAt: new Date() })
        .where(and(eq(creditBalance.userId, userId), lt(creditBalance.periodStart, start)));
      return allotment;
    }

    return row.credits;
  }

  return {
    async getBalance(userId) {
      await refillIfDue(userId);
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
        return { id: "", tier: "free", source: "default", startedAt: new Date().toISOString(), expiresAt: null };
      }

      return toSubscription(row);
    },

    async getUserTier(userId, defaultTier = "free" as UserTier) {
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
      // Refill-on-read: grants new users + resets rolled periods before reporting the balance.
      const credits = await refillIfDue(userId);
      return { credits };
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
