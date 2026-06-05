/**
 * Decision Log Repository — append-only typed decision entries.
 *
 * Per-scope storage (MVP: task; future: chat). Shared compaction logic depends
 * on this interface, not on any concrete table — the same code path serves
 * task_decision and a future chat_decision via different concrete repos.
 *
 * See `.claude/design/compaction-decision-log.md` §4.1, §4.6, §8.2.
 */

import type {
  CompactionEntry,
  CompactionSupersession,
  EntryType,
  ExtractionResult,
  ExtractionRow,
  FallbackTier,
  NewCompactionEntry,
  RawSupersession,
  ZapvolMessage,
} from "@zapvol/common";

export interface CompactionRepository {
  /** Active entries only (`superseded_by_entry_id IS NULL`). Hot path — every prefix build hits this. */
  findActiveEntries(taskId: string): Promise<CompactionEntry[]>;

  /** Active entries of a single type. Used by the prompt-builder to group by section. */
  findEntriesByType(taskId: string, entryType: EntryType): Promise<CompactionEntry[]>;

  /**
   * Insert new entries. Returns rows with assigned `id` and `addedAt`.
   * Caller is responsible for ordering against supersedeEntries (use a transaction).
   */
  appendEntries(taskId: string, entries: NewCompactionEntry[]): Promise<CompactionEntry[]>;

  /** Mark entries superseded by newer ones — append-only, never deletes. */
  supersedeEntries(taskId: string, supersessions: CompactionSupersession[]): Promise<void>;

  /**
   * Reload the messages of a completed turn — backs the `view_turn` agent tool
   * and Phase 3 / Phase 5b breach paths. Returns `null` if the turn doesn't
   * exist (e.g. assistant message was deleted).
   *
   * Nullable per project verb rules (`findX`).
   */
  findTurnMessages(taskId: string, assistantId: string): Promise<ZapvolMessage[] | null>;

  /**
   * Find the assistant id of the turn immediately preceding `assistantId`.
   * Used by the extraction worker's ordering check — turn N's extraction can
   * only proceed after turn N-1's extraction is `ready`.
   *
   * Returns `null` when `assistantId` is the first assistant turn of the task.
   */
  findPrevAssistantId(taskId: string, assistantId: string): Promise<string | null>;

  /**
   * Atomically commit one extraction run. In a single transaction:
   * 1. INSERT new entries (returns assigned `id`s)
   * 2. UPDATE supersessions — `byEntryId` resolved against the just-inserted entries
   * via the caller-supplied resolver (anchor strategy lives in worker-helpers)
   * 3. UPDATE the `task_compaction_log` row → `ready` with tier + delta counts
   *
   * Partial failure rolls back — either all three steps land or none do. This
   * prevents the "entries committed but job stuck processing" zombie state.
   *
   * Cross-table (writes to `task_compaction` AND `task_compaction_log`) — same
   * pattern as `schedule-repository.markRun` which spans `schedule` + `schedule_run`.
   */
  commitExtraction(
    taskId: string,
    params: {
      extractionRow: ExtractionRow;
      newEntries: readonly NewCompactionEntry[];
      rawSupersessions: readonly RawSupersession[];
      /** Anchor strategy — typically `resolveSupersessions` from `worker-helpers`. */
      resolveSupersessions: (
        raw: readonly RawSupersession[],
        inserted: readonly CompactionEntry[],
      ) => CompactionSupersession[];
      fallbackTier: FallbackTier;
    },
  ): Promise<{ insertedEntries: CompactionEntry[] }>;
}

/** Re-export so callers don't need a second import for the obvious companion type. */
export type { ExtractionResult };
