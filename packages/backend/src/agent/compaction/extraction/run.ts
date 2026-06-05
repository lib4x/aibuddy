/**
 * Run one decision-log extraction — environment-agnostic worker body.
 *
 * Both the server's BullMQ worker (`apps/server/src/jobs/compaction-extract-worker.ts`)
 * and the desktop's inline queue closure (`apps/desktop/src/main/handlers/agent-handler.ts`)
 * call this function with their respective `CompactionDeps`. Server gets PG
 * repos + BullMQ retry; desktop gets SQLite repos + best-effort inline run.
 *
 * Five-step pipeline (per `.claude/design/compaction-decision-log.md` §5.6):
 * 1. Acquire job row (UNIQUE = idempotency lock)
 * 2. Ordering check — turn N-1 must be `ready`
 * 3. Reconstruct working state (turn messages + active entries)
 * 4. Run three-tier extraction
 * 5. Atomic commit via `compactionRepo.commitExtraction`
 *
 * On ordering deferral: throws `DeferredExtractionError`. Callers that have
 * retry semantics (BullMQ) recover; callers that don't (inline) log and drop.
 */

import type { CompactionDeps } from "../types";
import { extractCompactionEntries } from "./extract";
import { pickTurnUserAndAssistant, resolveSupersessions } from "./worker-helpers";

export interface RunCompactionExtractionParams {
  taskId: string;
  assistantId: string;
  deps: CompactionDeps;
}

/**
 * Sentinel thrown when the ordering check defers this run. BullMQ retries
 * with backoff; inline queues log and drop (acceptable — single-process desktop
 * has stronger natural ordering than the BullMQ case).
 */
export class DeferredExtractionError extends Error {
  constructor(prevAssistantId: string) {
    super(`extraction deferred — waiting on prev assistantId=${prevAssistantId}`);
    this.name = "DeferredExtractionError";
  }
}

export async function runCompactionExtraction(params: RunCompactionExtractionParams): Promise<void> {
  const { taskId, assistantId, deps } = params;
  const { compactionRepo, extractionJobRepo, logger } = deps;

  if (!compactionRepo || !extractionJobRepo) {
    // Caller wiring error — worker invoked without decision-log repos in deps.
    throw new Error("runCompactionExtraction requires compactionRepo + extractionJobRepo in CompactionDeps");
  }

  // ─── 1. Acquire job row (idempotency lock) ─────────────────────────────
  const row = await extractionJobRepo.upsertJob(taskId, assistantId);
  if (row.status === "ready") {
    logger.debug("compaction.extract_already_ready", { taskId, assistantId });
    return;
  }

  // ─── 2. Ordering check ───────────────────────────────────────────────────
  const prevAssistantId = await compactionRepo.findPrevAssistantId(taskId, assistantId);
  if (prevAssistantId) {
    const prevJob = await extractionJobRepo.findJobByAssistantId(taskId, prevAssistantId);
    if (!prevJob || prevJob.status !== "ready") {
      await extractionJobRepo.markPending(row);
      logger.info("compaction.extract_deferred_prev_not_ready", {
        taskId,
        assistantId,
        prevAssistantId,
        prevStatus: prevJob?.status ?? "missing",
      });
      throw new DeferredExtractionError(prevAssistantId);
    }
  }

  // ─── 3. Claim the row (CAS) + reconstruct working state ────────────────
  const claimed = await extractionJobRepo.markProcessing(row);
  if (!claimed) {
    // Another worker (or our prior crashed self that BullMQ now retried)
    // already holds the lock. Bail out — the other worker will commit, or
    // BullMQ's lock-expiry will requeue if it crashed.
    logger.info("compaction.extract_claim_lost", { taskId, assistantId, observedStatus: row.status });
    return;
  }

  const turnMessages = await compactionRepo.findTurnMessages(taskId, assistantId);
  if (!turnMessages) {
    const err = new Error(`turn messages not found for assistantId=${assistantId}`);
    await extractionJobRepo.markFailed(row, err);
    logger.warn("compaction.extract_turn_missing", { taskId, assistantId });
    return;
  }

  const turn = pickTurnUserAndAssistant(turnMessages);
  if (!turn) {
    const err = new Error("turn missing user or assistant message");
    await extractionJobRepo.markFailed(row, err);
    logger.warn("compaction.extract_turn_malformed", {
      taskId,
      assistantId,
      messageCount: turnMessages.length,
      roles: turnMessages.map((m) => m.role),
    });
    return;
  }

  const prevActive = await compactionRepo.findActiveEntries(taskId);

  // ─── 4. Run extraction (never throws by contract) ────────────────────────
  let result;
  try {
    result = await extractCompactionEntries({
      deps,
      assistantId,
      prevActiveEntries: prevActive,
      newTurn: turn,
    });
  } catch (err) {
    const error = err instanceof Error ? err : new Error(String(err));
    await extractionJobRepo.markFailed(row, error);
    logger.error("compaction.extract_unexpected_throw", { taskId, assistantId, error });
    throw error;
  }

  // ─── 5. Atomic commit ────────────────────────────────────────────────────
  try {
    await compactionRepo.commitExtraction(taskId, {
      extractionRow: row,
      newEntries: result.newEntries,
      rawSupersessions: result.supersessions,
      resolveSupersessions,
      fallbackTier: result.fallbackTier,
    });
    logger.info("compaction.extract_completed", {
      taskId,
      assistantId,
      tier: result.fallbackTier,
      addedEntryCount: result.newEntries.length,
      supersededEntryCount: result.supersessions.length,
    });
  } catch (err) {
    const error = err instanceof Error ? err : new Error(String(err));
    await extractionJobRepo.markFailed(row, error);
    logger.error("compaction.extract_commit_failed", { taskId, assistantId, error });
    throw error;
  }
}
