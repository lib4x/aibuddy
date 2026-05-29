/**
 * Compaction Application Repository — audit table for when a compaction artifact
 * is applied to a prefix / messages.
 *
 * 一个 production 可被多次 application(C2 压缩物在后续每个 step 的 Phase R replay 中应用,
 * 但 Phase R replay 不单独记 application —— 它是延续而非新动作)。
 *
 * 只记"新动作":
 *   - prepareRoundMessages 内 setup phase 决策(每轮 1-3 条)
 *   - stepCompactor Phase 4 新激活 RoundReplacement
 *   - stepCompactor Phase 5 应用 D1 占位
 */

import type { CompactionApplication, CompactionApplicationInput, CompactionApplicationType } from "@zapvol/common";

export interface CompactionApplicationRepository {
  /** Record a new application event. Returns inserted row's id. */
  record(input: CompactionApplicationInput): Promise<string>;

  /**
   * Batch insert N application events in one SQL roundtrip. Used by the batched
   * audit service to amortize DB write cost across high-frequency events.
   *
   * Empty array → no-op. Failures throw (caller catches at fire-and-forget boundary).
   */
  recordBatch(inputs: CompactionApplicationInput[]): Promise<void>;

  /** Get a single application by id. */
  getById(id: string): Promise<CompactionApplication | null>;

  /** List applications for a task, newest first. */
  listByTask(taskId: string, limit?: number): Promise<CompactionApplication[]>;

  /**
   * List applications for a specific step (ORDER BY seq_in_step ASC).
   * Used to show step-by-step compaction actions in admin UI.
   */
  listByStep(taskId: string, assistantId: string, stepIndex: number): Promise<CompactionApplication[]>;

  /**
   * List applications that referenced a specific production (1:N relation).
   * Used to compute "how many times was this compacted artifact reused".
   */
  listByProduction(productionId: string): Promise<CompactionApplication[]>;

  /**
   * Aggregate: count per applicationType for a task.
   * Used by admin metrics endpoint.
   */
  summarizeByTask(taskId: string): Promise<
    Array<{
      applicationType: CompactionApplicationType;
      count: number;
      totalReduction: number;
    }>
  >;
}
