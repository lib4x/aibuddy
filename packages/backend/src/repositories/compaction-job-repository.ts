/**
 * Compaction Job Repository — process state for the per-turn compaction
 * extraction workers.
 *
 * One row per (taskId, assistantId) pair representing "extract entries for this
 * completed turn". Lifecycle: pending → processing → ready | failed.
 */

import type { CompactionJobRow, FallbackTier } from "@zapvol/common";

export interface CompactionJobRepository {
  /**
   * Insert the row if it doesn't exist (status='pending'); return the current
   * row otherwise. Idempotent — backs the UNIQUE (task_id, assistant_id) lock
   * that prevents two workers racing on the same turn.
   */
  upsertJob(taskId: string, assistantId: string): Promise<CompactionJobRow>;

  /** Lookup for ordering check ("is the previous turn's extraction ready yet?"). */
  findJobByAssistantId(taskId: string, assistantId: string): Promise<CompactionJobRow | null>;

  /** Transition row back to pending (after an ordering defer or retryable failure). */
  markPending(row: CompactionJobRow): Promise<void>;

  /**
   * Atomic claim. CAS: only the caller whose UPDATE actually flipped the row
   * status to `processing` returns `true`. Concurrent callers (or callers
   * re-entering after another worker already claimed) get `false` and must
   * abort — they did NOT win the race.
   *
   * Predicate: `status IN ('pending', 'failed')`. A `processing` row already
   * has an owner (live worker or crashed-but-pre-BullMQ-retry); a `ready` row
   * is done.
   *
   * Also stamps `processing_at` and bumps `attempt_count` on win.
   */
  markProcessing(row: CompactionJobRow): Promise<boolean>;

  /**
   * Finalize success WITHOUT a summary commit — stamp `completed_at` + tier.
   * The normal summarize path commits via `compactionRepo.commitSummary` (which marks
   * the log ready inline, in the same transaction). This standalone primitive
   * covers any "job done, no new generation written" transition; with eager
   * summarize-self every turn commits a generation, so the driver no longer calls it
   * (kept as a valid state-machine primitive — e.g. future skip/no-op summarizes).
   */
  markReady(row: CompactionJobRow, fallbackTier: FallbackTier): Promise<void>;

  /** Finalize failure — stamp `error`, bump `attempt_count`. */
  markFailed(row: CompactionJobRow, error: Error): Promise<void>;
}
