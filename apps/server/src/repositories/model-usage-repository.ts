import { and, eq, gte, sql } from "drizzle-orm";

import type { ModelInteraction } from "@aibuddy/ai";

import type { Database } from "@/db";
import { modelUsage } from "@/db/schemas";
import { toNewModelUsage } from "@/mappers/model-usage-mapper";

/** One day's summed tokens (day = `YYYY-MM-DD` in the requested timezone). */
export interface DailyTokens {
  day: string;
  tokens: number;
}

export interface ModelUsageRepository {
  /** Persist one metered model interaction with its write-time cost (null = unpriced). */
  record(event: ModelInteraction, costUsd: number | null): Promise<void>;
  /** Per-day token totals for a user since `since`, bucketed in `tz`. Sparse (only days with rows). */
  dailyTokens(userId: string, since: Date, tz: string): Promise<DailyTokens[]>;
}

export function createModelUsageRepository(db: Database): ModelUsageRepository {
  return {
    async record(event: ModelInteraction, costUsd: number | null): Promise<void> {
      await db.insert(modelUsage).values(toNewModelUsage(event, costUsd));
    },

    async dailyTokens(userId: string, since: Date, tz: string): Promise<DailyTokens[]> {
      const rows = await db
        .select({
          day: sql<string>`to_char((${modelUsage.createdAt} AT TIME ZONE ${tz})::date, 'YYYY-MM-DD')`.as("day"),
          // bigint sum arrives as string from the driver — Number() in the mapper below.
          tokens: sql<string>`coalesce(sum(${modelUsage.totalTokens}), 0)`,
        })
        .from(modelUsage)
        .where(and(eq(modelUsage.userId, userId), gte(modelUsage.createdAt, since)))
        .groupBy(sql`1`)
        .orderBy(sql`1`);
      return rows.map((r) => ({ day: r.day, tokens: Number(r.tokens) }));
    },
  };
}
