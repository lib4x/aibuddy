/**
 * Step-level compaction audit recorder — best-effort observer.
 *
 * Shared by tool/drop.ts (Phase 5a/5b) + tool/compact.ts (Phase 3) +
 * tool/precompact.ts (supersession). Failure to write the audit row does NOT
 * abort the surrounding compaction step — audit is a side-effect, not a
 * transactional partner.
 *
 * Gated by `deps.compactionAuditRepo` presence:
 * - decision-log mode → records every event
 * - absent-repo mode (compactionAuditRepo not wired) → no-op
 *
 * See `.claude/design/compaction-decision-log.md` §4.3.
 */

import type { CompactionPhase, NewCompactionEvent } from "@zapvol/common";

import type { CompactionDeps } from "../types";

export async function recordCompactionAudit(
  deps: CompactionDeps,
  event: NewCompactionEvent & { phase: CompactionPhase },
): Promise<void> {
  if (!deps.compactionAuditRepo) return;
  try {
    await deps.compactionAuditRepo.recordEvent(deps.taskId, event);
  } catch (err) {
    deps.logger.warn("compaction.audit_record_failed", {
      taskId: deps.taskId,
      phase: event.phase,
      toolCallId: event.toolCallId,
      error: err,
    });
  }
}
