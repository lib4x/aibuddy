import { and, eq, sql } from "drizzle-orm";

import type { Database } from "@/db";
import { creditLedger } from "@/db/schemas";

export interface TaskOverviewRepository {
  getCredits(userId: string, taskId: string): Promise<{ consumed: number; transactionCount: number }>;
}

export function createTaskOverviewRepository(db: Database): TaskOverviewRepository {
  return {
    async getCredits(userId, taskId) {
      const [row] = await db
        .select({
          consumed: sql<string>`coalesce(sum(abs(${creditLedger.amount})), 0)`,
          transactionCount: sql<string>`count(*)`,
        })
        .from(creditLedger)
        .where(
          and(
            eq(creditLedger.userId, userId),
            eq(creditLedger.type, "consume"),
            sql`split_part(${creditLedger.referenceId}, ':', 1) = ${taskId}`,
          ),
        );
      return { consumed: Number(row?.consumed ?? 0), transactionCount: Number(row?.transactionCount ?? 0) };
    },
  };
}
