/**
 * Compaction Production Repository — audit table for compaction-artifact creation events.
 *
 * 写入端:fire-and-forget,失败不阻塞 hot path(producer 内 catch + log)。
 * 读取端:admin / dev observability queries。
 *
 * Design: see marketing doc § 整体执行模型 → 压缩审计 + walkthrough doc §11.
 */

import type { CompactionProduction, CompactionProductionInput, CompactionProductionType } from "@zapvol/common";

export interface CompactionProductionRepository {
  /** Record a new production event. Returns inserted row's id (string UUID). */
  record(input: CompactionProductionInput): Promise<string>;

  /**
   * Batch insert N production events in one SQL roundtrip. Used by the batched
   * audit service to amortize DB write cost across high-frequency events.
   *
   * Empty array → no-op. Failures throw (caller catches at fire-and-forget boundary).
   * Order is preserved by DB insert sequence (createdAt is server-side DEFAULT NOW()).
   */
  recordBatch(inputs: CompactionProductionInput[]): Promise<void>;

  /** Get a single production by id. */
  getById(id: string): Promise<CompactionProduction | null>;

  /**
   * List productions for a task, newest first.
   * limit: max rows (default 100, hard cap 500)
   */
  listByTask(taskId: string, limit?: number): Promise<CompactionProduction[]>;

  /** List productions for a specific assistant message (round). */
  listByAssistant(assistantId: string): Promise<CompactionProduction[]>;

  /**
   * Aggregate: count + total reduction per productionType for a task.
   * Used by admin metrics endpoint.
   */
  summarizeByTask(taskId: string): Promise<
    Array<{
      productionType: CompactionProductionType;
      count: number;
      totalRawBytes: number;
      totalCompactedBytes: number;
      totalReduction: number;
    }>
  >;
}
