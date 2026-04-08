import { eq } from "drizzle-orm";

import { createLogger } from "@/lib/logger";
import type { Database } from "@/db";
import { creditBalance, creditLedger } from "@/db/schemas";

const log = createLogger("admin-credit");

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
  };
}
