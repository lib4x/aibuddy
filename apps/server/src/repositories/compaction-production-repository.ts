import { count, desc, eq, sum } from "drizzle-orm";

import type { CompactionProductionInput, CompactionProductionType } from "@zapvol/common";
import type { CompactionProductionRepository } from "@zapvol/backend";

import type { Database } from "@/db";
import { compactionProduction } from "@/db/schemas";
import { toCompactionProduction } from "@/mappers/compaction-audit-mapper";

const DEFAULT_LIMIT = 100;
const MAX_LIMIT = 500;

/** Map input → drizzle row,统一 single + batch insert 的 nullable 字段处理 */
function toRow(input: CompactionProductionInput) {
  return {
    taskId: input.taskId,
    assistantId: input.assistantId ?? null,
    productionType: input.productionType,
    triggeredBy: input.triggeredBy,
    rawDataRef: input.rawDataRef ?? null,
    rawSizeBytes: input.rawSizeBytes ?? null,
    compactedData: input.compactedData ?? null,
    compactedSizeBytes: input.compactedSizeBytes ?? null,
    toolCallId: input.toolCallId ?? null,
    toolName: input.toolName ?? null,
    metadata: input.metadata ?? null,
  };
}

export function createCompactionProductionRepository(db: Database): CompactionProductionRepository {
  return {
    async record(input) {
      const [row] = await db
        .insert(compactionProduction)
        .values(toRow(input))
        .returning({ id: compactionProduction.id });
      return row.id;
    },

    async recordBatch(inputs) {
      if (inputs.length === 0) return;
      await db.insert(compactionProduction).values(inputs.map(toRow));
    },

    async getById(id) {
      const row = await db.query.compactionProduction.findFirst({
        where: eq(compactionProduction.id, id),
      });
      return row ? toCompactionProduction(row) : null;
    },

    async listByTask(taskId, limit = DEFAULT_LIMIT) {
      const rows = await db.query.compactionProduction.findMany({
        where: eq(compactionProduction.taskId, taskId),
        orderBy: desc(compactionProduction.createdAt),
        limit: Math.min(limit, MAX_LIMIT),
      });
      return rows.map(toCompactionProduction);
    },

    async listByAssistant(assistantId) {
      const rows = await db.query.compactionProduction.findMany({
        where: eq(compactionProduction.assistantId, assistantId),
        orderBy: desc(compactionProduction.createdAt),
        limit: MAX_LIMIT,
      });
      return rows.map(toCompactionProduction);
    },

    async summarizeByTask(taskId) {
      const rows = await db
        .select({
          productionType: compactionProduction.productionType,
          count: count(),
          totalRawBytes: sum(compactionProduction.rawSizeBytes).mapWith(Number),
          totalCompactedBytes: sum(compactionProduction.compactedSizeBytes).mapWith(Number),
        })
        .from(compactionProduction)
        .where(eq(compactionProduction.taskId, taskId))
        .groupBy(compactionProduction.productionType);

      return rows.map((r) => ({
        productionType: r.productionType as CompactionProductionType,
        count: Number(r.count),
        totalRawBytes: r.totalRawBytes ?? 0,
        totalCompactedBytes: r.totalCompactedBytes ?? 0,
        totalReduction: (r.totalRawBytes ?? 0) - (r.totalCompactedBytes ?? 0),
      }));
    },
  };
}
