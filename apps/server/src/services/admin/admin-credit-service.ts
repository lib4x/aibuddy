import { count, desc, eq } from "drizzle-orm";

import { createLogger } from "@/lib/logger";
import type { Database } from "@/db";
import { creditBalance, creditLedger } from "@/db/schemas";

const log = createLogger("admin-credit");

export interface AdminCreditLedgerEntry {
  id: string;
  type: string;
  amount: number;
  balanceAfter: number;
  description: string | null;
  createdAt: string;
}

export interface AdminUserCredits {
  balance: number;
  periodStart: string;
  periodEnd: string | null;
  ledger: {
    items: AdminCreditLedgerEntry[];
    total: number;
    page: number;
    pageSize: number;
  };
}

function toLedgerEntry(row: typeof creditLedger.$inferSelect): AdminCreditLedgerEntry {
  return {
    id: row.id,
    type: row.type,
    amount: row.amount,
    balanceAfter: row.balanceAfter,
    description: row.description,
    createdAt: row.createdAt.toISOString(),
  };
}

export function createAdminCreditService(db: Database) {
  return {
    async adjustCredits(data: { userId: string; amount: number; description: string }) {
      // Get or create balance
      let balance = await db.query.creditBalance.findFirst({
        where: eq(creditBalance.userId, data.userId),
      });

      if (!balance) {
        const [created] = await db.insert(creditBalance).values({ userId: data.userId, credits: 0 }).returning();
        balance = created;
      }

      const newCredits = balance.credits + data.amount;

      // Update balance
      await db
        .update(creditBalance)
        .set({ credits: newCredits, updatedAt: new Date() })
        .where(eq(creditBalance.userId, data.userId));

      // Record ledger entry
      await db.insert(creditLedger).values({
        userId: data.userId,
        type: "adjust",
        amount: data.amount,
        balanceAfter: newCredits,
        description: data.description,
      });
      log.info("admin.credit.adjusted", { userId: data.userId, amount: data.amount, balanceAfter: newCredits });

      return { credits: newCredits };
    },

    async getUserCredits(userId: string, params: { page: number; pageSize: number }): Promise<AdminUserCredits> {
      const { page, pageSize } = params;
      const [balance, [{ total }], ledgerRows] = await Promise.all([
        db.query.creditBalance.findFirst({ where: eq(creditBalance.userId, userId) }),
        db.select({ total: count() }).from(creditLedger).where(eq(creditLedger.userId, userId)),
        db.query.creditLedger.findMany({
          where: eq(creditLedger.userId, userId),
          orderBy: desc(creditLedger.createdAt),
          limit: pageSize,
          offset: (page - 1) * pageSize,
        }),
      ]);

      return {
        balance: balance?.credits ?? 0,
        periodStart: (balance?.periodStart ?? new Date()).toISOString(),
        periodEnd: balance?.periodEnd?.toISOString() ?? null,
        ledger: {
          items: ledgerRows.map(toLedgerEntry),
          total,
          page,
          pageSize,
        },
      };
    },
  };
}
