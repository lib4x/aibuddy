/**
 * Extraction Job Repository — process state for decision-log extraction workers.
 *
 * One row per (taskId, assistantId) pair representing "extract entries for this
 * completed turn". Lifecycle: pending → processing → ready | failed.
 *
 * See `.claude/design/compaction-decision-log.md` §4.2, §5.6.
 */

import type { ExtractionResult, ExtractionRow } from "@zapvol/common";

export interface ExtractionJobRepository {
  /**
   * Insert the row if it doesn't exist (status='pending'); return the current
   * row otherwise. Idempotent — backs the UNIQUE (task_id, assistant_id) lock
   * that prevents two workers racing on the same turn.
   */
  upsertJob(taskId: string, assistantId: string): Promise<ExtractionRow>;

  /** Lookup for ordering check ("is the previous turn's extraction ready yet?"). */
  findJobByAssistantId(taskId: string, assistantId: string): Promise<ExtractionRow | null>;

  /** Transition row back to pending (after an ordering defer or retryable failure). */
  markPending(row: ExtractionRow): Promise<void>;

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
  markProcessing(row: ExtractionRow): Promise<boolean>;

  /** Finalize success — stamp `completed_at`, record tier + delta counts. */
  markReady(row: ExtractionRow, result: ExtractionResult): Promise<void>;

  /** Finalize failure — stamp `error`, bump `attempt_count`. */
  markFailed(row: ExtractionRow, error: Error): Promise<void>;
}
