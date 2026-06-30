/**
 * Rolling Summary Repository — append-only rolling-summary generations.
 *
 * Per-scope storage (MVP: task; future: chat). Shared compaction logic depends
 * on this interface, not on any concrete table — the same code path serves
 * `task_compaction` and a future chat-scoped table via different concrete repos.
 *
 * Rolling stores ONE cumulative summary per summarize (latest = current).
 */

import type { CompactionJobRow, NewRollingSummary, RollingSummary, ZapvolMessage } from "@zapvol/common";

export interface CompactionRepository {
  /**
   * The most recent rolling-summary generation (highest `id`). `task_compaction`
   * holds only committed summarizes, so the highest id is the newest usable summary.
   * Hot path — every turn-start prefix build (`buildTurnInput`) hits this. `null`
   * until the first summarize lands (cold start / single-turn task).
   */
  findLatestSummary(taskId: string): Promise<RollingSummary | null>;

  /**
   * The rolling-summary generation whose anchor turn is the closest one **at or
   * before** `beforeAssistantId` (a floor lookup by turn order) — maximal coverage
   * not exceeding the boundary.
   *
   * Selection is by the boundary, NOT by readiness. Writes are eager (every turn
   * summarizes itself at its own onFinish, anchor=self), so a newer generation may
   * already be committed and cover the most-recent turn — it is deliberately
   * excluded here, by the boundary, so the recent turn(s) stay raw (summary covers
   * ≤ anchor; the raw window starts after the anchor). `task_compaction` holds only
   * committed summarizes, so every candidate is already usable — readiness filters
   * nothing.
   *
   * Doubles as lag tolerance: if the generation anchored at the boundary isn't
   * committed yet (eager summarize still running), this returns the next-older committed
   * generation → the raw window simply widens, never blocks. `null` when no
   * generation sits at or before the boundary (cold start / boundary precedes the
   * first summarize).
   */
  findSummaryAtOrBefore(taskId: string, beforeAssistantId: string): Promise<RollingSummary | null>;

  /**
   * ALL committed summary generations whose anchor turn is at or before
   * `beforeAssistantId`, oldest→newest by turn order (empty when none).
   *
   * Backs the **V2 per-turn engine** only: rolling reads ONE generation
   * (`findSummaryAtOrBefore`), but per-turn renders a window of recent per-turn
   * summaries + a dropped-turn index, so it needs the full list ≤ the anchor.
   * The rolling engine never calls this.
   */
  findSummariesUpTo(taskId: string, beforeAssistantId: string): Promise<RollingSummary[]>;

  /**
   * Reload the messages of a completed turn — backs the `view_turn` agent tool,
   * the summarize worker's input, and Phase 5b breach recovery. `null` if the turn
   * doesn't exist (e.g. assistant message was deleted).
   *
   * Nullable per project verb rules (`findX`).
   */
  findTurnMessages(taskId: string, assistantId: string): Promise<ZapvolMessage[] | null>;

  /**
   * Find the assistant id of the turn immediately preceding `assistantId`.
   * Used by the summarize worker's ordering check — turn N's summarize can only proceed
   * after turn N-1's summarize is `ready` (no-gap rolling chain).
   *
   * Returns `null` when `assistantId` is the first assistant turn of the task.
   */
  findPrevAssistantId(taskId: string, assistantId: string): Promise<string | null>;

  /**
   * Atomically commit one summarize. In a single transaction:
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
