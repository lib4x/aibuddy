/**
 * Rolling Summary Repository (V6) — append-only rolling-summary generations.
 *
 * Per-scope storage (MVP: task; future: chat). Shared compaction logic depends
 * on this interface, not on any concrete table — the same code path serves
 * `task_compaction` and a future chat-scoped table via different concrete repos.
 *
 * Reshaped from the decision-log entry interface: rolling stores ONE cumulative
 * summary per fold (latest = current), not many typed entries per turn.
 *
 * See `.claude/design/compaction-v6-rolling.md` §3, §3.1.
 */

import type { CompactionJobRow, NewRollingSummary, RollingSummary, ZapvolMessage } from "@zapvol/common";

export interface CompactionRepository {
  /**
   * Latest ready rolling-summary generation (highest `id`). Hot path — every
   * turn-start prefix build (`buildTurnInput`) hits this. `null` until the first
   * fold lands (cold start / single-turn task).
   */
  findLatestReadySummary(taskId: string): Promise<RollingSummary | null>;

  /**
   * Reload the messages of a completed turn — backs the `view_turn` agent tool,
   * the fold worker's input, and Phase 5b breach recovery. `null` if the turn
   * doesn't exist (e.g. assistant message was deleted).
   *
   * Nullable per project verb rules (`findX`).
   */
  findTurnMessages(taskId: string, assistantId: string): Promise<ZapvolMessage[] | null>;

  /**
   * Find the assistant id of the turn immediately preceding `assistantId`.
   * Used by the fold worker's ordering check — turn N's fold can only proceed
   * after turn N-1's fold is `ready` (no-gap rolling chain, §12 P5).
   *
   * Returns `null` when `assistantId` is the first assistant turn of the task.
   */
  findPrevAssistantId(taskId: string, assistantId: string): Promise<string | null>;

  /**
   * Atomically commit one fold. In a single transaction:
   * 1. INSERT the new rolling-summary generation row (append-only).
   * 2. UPDATE the `task_compaction_log` row → `ready` with tier + completedAt.
   *
   * Partial failure rolls back — either both land or neither does. Prevents the
   * "summary committed but job stuck processing" zombie state.
   *
   * Cross-table (writes `task_compaction` AND `task_compaction_log`) — same
   * pattern as `schedule-repository.markRun` (spans `schedule` + `schedule_run`).
   */
  commitSummary(
    taskId: string,
    params: { jobRow: CompactionJobRow; summary: NewRollingSummary },
  ): Promise<{ summary: RollingSummary }>;
}
