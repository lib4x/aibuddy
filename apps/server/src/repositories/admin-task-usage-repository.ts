import { and, desc, gte, lt, sql } from "drizzle-orm";

import type { AdminTaskModelUsage, AdminTaskTokenDay } from "@aibuddy/common";

import type { Database } from "@/db";
import { taskTokenUsage } from "@/db/schemas";

export interface AdminTaskUsageRepository {
  getDailyUsage(since: Date, until: Date): Promise<AdminTaskTokenDay[]>;
  getModelUsage(since: Date, until: Date): Promise<AdminTaskModelUsage[]>;
}

export function createAdminTaskUsageRepository(db: Database): AdminTaskUsageRepository {
  const totalTokens = sql<number>`coalesce(sum(${taskTokenUsage.totalTokens}), 0)::float8`;
  return {
    async getDailyUsage(since, until) {
      const day = sql<string>`to_char(${taskTokenUsage.createdAt} AT TIME ZONE 'UTC', 'YYYY-MM-DD')`;
      return db
        .select({
          day,
          inputTokens: sql<number>`coalesce(sum(${taskTokenUsage.inputTokens}), 0)::float8`,
          outputTokens: sql<number>`coalesce(sum(${taskTokenUsage.outputTokens}), 0)::float8`,
          totalTokens,
        })
        .from(taskTokenUsage)
        .where(and(gte(taskTokenUsage.createdAt, since), lt(taskTokenUsage.createdAt, until)))
        .groupBy(day)
        .orderBy(day);
    },
    async getModelUsage(since, until) {
      const model = sql<string | null>`nullif(btrim(${taskTokenUsage.model}), '')`;
      return db
        .select({ model, totalTokens, taskCount: sql<number>`count(distinct ${taskTokenUsage.taskId})::int` })
        .from(taskTokenUsage)
        .where(and(gte(taskTokenUsage.createdAt, since), lt(taskTokenUsage.createdAt, until)))
        .groupBy(model)
        .orderBy(desc(totalTokens), model)
        .limit(8);
    },
  };
}
