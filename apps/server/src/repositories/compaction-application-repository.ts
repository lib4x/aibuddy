import { and, asc, count, desc, eq, sql, sum } from "drizzle-orm";

import type { CompactionApplicationInput, CompactionApplicationType } from "@zapvol/common";
import type { CompactionApplicationRepository } from "@zapvol/backend";

import type { Database } from "@/db";
import { compactionApplication } from "@/db/schemas";
import { toCompactionApplication } from "@/mappers/compaction-audit-mapper";

const DEFAULT_LIMIT = 100;
const MAX_LIMIT = 500;

/** Map input → drizzle row */
function toRow(input: CompactionApplicationInput) {
  return {
    taskId: input.taskId,
    assistantId: input.assistantId ?? null,
    applicationType: input.applicationType,
    triggeredBy: input.triggeredBy,
    stepIndex: input.stepIndex ?? null,
    phase: input.phase ?? null,
    seqInStep: input.seqInStep ?? null,
    productionId: input.productionId ?? null,
    tokensBefore: input.tokensBefore ?? null,
    tokensAfter: input.tokensAfter ?? null,
    metadata: input.metadata ?? null,
  };
}

export function createCompactionApplicationRepository(db: Database): CompactionApplicationRepository {
  return {
    async record(input) {
      const [row] = await db
        .insert(compactionApplication)
        .values(toRow(input))
        .returning({ id: compactionApplication.id });
      return row.id;
    },

    async recordBatch(inputs) {
      if (inputs.length === 0) return;
      await db.insert(compactionApplication).values(inputs.map(toRow));
    },

    async getById(id) {
      const row = await db.query.compactionApplication.findFirst({
        where: eq(compactionApplication.id, id),
      });
      return row ? toCompactionApplication(row) : null;
    },

    async listByTask(taskId, limit = DEFAULT_LIMIT) {
      const rows = await db.query.compactionApplication.findMany({
        where: eq(compactionApplication.taskId, taskId),
        orderBy: desc(compactionApplication.appliedAt),
        limit: Math.min(limit, MAX_LIMIT),
      });
      return rows.map(toCompactionApplication);
    },

    async listByStep(taskId, assistantId, stepIndex) {
      const rows = await db.query.compactionApplication.findMany({
        where: and(
          eq(compactionApplication.taskId, taskId),
          eq(compactionApplication.assistantId, assistantId),
          eq(compactionApplication.stepIndex, stepIndex),
        ),
        orderBy: asc(compactionApplication.seqInStep),
      });
      return rows.map(toCompactionApplication);
    },

    async listByProduction(productionId) {
      const rows = await db.query.compactionApplication.findMany({
        where: eq(compactionApplication.productionId, productionId),
        orderBy: asc(compactionApplication.appliedAt),
        limit: MAX_LIMIT,
      });
      return rows.map(toCompactionApplication);
    },

    async summarizeByTask(taskId) {
      const rows = await db
        .select({
          applicationType: compactionApplication.applicationType,
          count: count(),
          totalReduction: sum(
            sql<number>`COALESCE(${compactionApplication.tokensBefore}, 0) - COALESCE(${compactionApplication.tokensAfter}, 0)`,
          ).mapWith(Number),
        })
        .from(compactionApplication)
        .where(eq(compactionApplication.taskId, taskId))
        .groupBy(compactionApplication.applicationType);

      return rows.map((r) => ({
        applicationType: r.applicationType as CompactionApplicationType,
        count: Number(r.count),
        totalReduction: r.totalReduction ?? 0,
      }));
    },
  };
}
