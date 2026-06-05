/**
 * Compaction Audit Repository — step-level compaction event trail.
 *
 * Selective recording: only `phase3_lazy_compact` / `phase5a_drop` /
 * `phase5b_breach` / `supersession` (the rare + lossy events). Routine
 * precompact / promote stay in the logger.
 *
 * UNIQUE (task_id, tool_call_id, phase) — same tool + same phase never
 * double-records on retry.
 *
 * See `.claude/design/compaction-decision-log.md` §4.3.
 */

import type { CompactionEvent, CompactionPhase, NewCompactionEvent } from "@zapvol/common";

export interface CompactionAuditRepository {
  /** Idempotent insert (UNIQUE constraint absorbs duplicate phase per tool call). */
  recordEvent(taskId: string, event: NewCompactionEvent): Promise<void>;

  findEventsByTask(taskId: string): Promise<CompactionEvent[]>;

  /** Ops-dashboard query: "show every phase5b_breach in the last 24h". */
  findEventsByPhase(phase: CompactionPhase, since: Date): Promise<CompactionEvent[]>;
}
