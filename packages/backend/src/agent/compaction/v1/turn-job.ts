/**
 * Turn-end rolling fold job — the driver that folds the previous completed turn
 * into the rolling summary and persists it. Environment-agnostic worker body.
 *
 * Both the server's BullMQ worker (`apps/server/src/jobs/compaction-fold-worker.ts`)
 * and the desktop's inline queue closure (`apps/desktop/src/main/handlers/agent-handler.ts`)
 * call `runCompactionJob` with their respective `CompactionDeps`. Server gets PG
 * repos + BullMQ retry; desktop gets SQLite repos + best-effort inline run.
 *
 * Pipeline (per `.claude/design/compaction-v6-rolling.md` §5):
 * 1. Acquire job row (UNIQUE = idempotency lock)
 * 2. One-turn delay — fold R_{n-1} (keep R_n raw); first turn = no-op
 * 3. Ordering check — job(turnToFold) must be `ready`
 * 4. Reconstruct the turn to fold + load the prior rolling summary
 * 5. `foldTurnIntoSummary` (deterministic touched + incremental narrative)
 * 6. Atomic commit via `compactionRepo.commitSummary`
 *
 * On ordering deferral: throws `DeferredFoldError`. Callers that have
 * retry semantics (BullMQ) recover; callers that don't (inline) log and drop.
 *
 * Also hosts the pure helper `pickTurnUserAndAssistant` — turn reconstruction
 * from repo-read messages. A job concern (repo-read assembly), not part of the
 * pure `turn/` fold, so it lives with the driver.
 */

import type { ZapvolMessage, ZapvolUIMessage } from "@zapvol/common";

import type { CompactionDeps, Turn } from "../types";
import { foldTurnIntoSummary } from "./turn/fold";

export interface RunCompactionJobParams {
  taskId: string;
  assistantId: string;
  deps: CompactionDeps;
}

/**
 * Sentinel thrown when the ordering check defers this run. BullMQ retries
 * with backoff; inline queues log and drop (acceptable — single-process desktop
 * has stronger natural ordering than the BullMQ case).
 */
export class DeferredFoldError extends Error {
  constructor(prevAssistantId: string) {
    super(`fold deferred — waiting on prev assistantId=${prevAssistantId}`);
    this.name = "DeferredFoldError";
  }
}

export async function runCompactionJob(params: RunCompactionJobParams): Promise<void> {
  const { taskId, assistantId, deps } = params;
  const { compactionRepo, compactionJobRepo, logger } = deps;

  if (!compactionRepo || !compactionJobRepo) {
    // Caller wiring error — worker invoked without compaction repos in deps.
    throw new Error("runCompactionJob requires compactionRepo + compactionJobRepo in CompactionDeps");
  }

  // ─── 1. Acquire job row (idempotency lock) ─────────────────────────────
  const row = await compactionJobRepo.upsertJob(taskId, assistantId);
  if (row.status === "ready") {
    logger.debug("compaction.fold_already_ready", { taskId, assistantId });
    return;
  }

  // ─── 2. One-turn delay — fold R_{n-1}, keep R_n raw ────────────────────
  // The turn that just completed (`assistantId` = R_n) stays raw for the next
  // turn (recency protection + async-fold lag buffer, §5.3). What we fold now
  // is the PREVIOUS completed turn (R_{n-1}), which has safely fallen behind the
  // raw window.
  const turnToFold = await compactionRepo.findPrevAssistantId(taskId, assistantId);
  if (!turnToFold) {
    // R_n is the first completed turn — no prior turn to fold yet (R_1 stays raw
    // until the next turn completes). Mark this job ready so the next turn's
    // ordering check passes. No rolling row is written.
    await compactionJobRepo.markReady(row, "heuristic");
    logger.debug("compaction.fold_noop_first_turn", { taskId, assistantId });
    return;
  }

  // ─── 3. Ordering check ───────────────────────────────────────────────────
  // To fold R_{n-1} we need the rolling summary covering R_{n-2} ready. That
  // summary is written by job(R_{n-1}) — so require job(turnToFold) ready.
  const prevJob = await compactionJobRepo.findJobByAssistantId(taskId, turnToFold);
  if (!prevJob || prevJob.status !== "ready") {
    await compactionJobRepo.markPending(row);
    logger.info("compaction.fold_deferred_prev_not_ready", {
      taskId,
      assistantId,
      turnToFold,
      prevStatus: prevJob?.status ?? "missing",
    });
    throw new DeferredFoldError(turnToFold);
  }

  // ─── 4. Claim the row (CAS) + reconstruct working state ────────────────
  const claimed = await compactionJobRepo.markProcessing(row);
  if (!claimed) {
    // Another worker (or our prior crashed self that BullMQ now retried)
    // already holds the lock. Bail out — the other worker will commit, or
    // BullMQ's lock-expiry will requeue if it crashed.
    logger.info("compaction.fold_claim_lost", { taskId, assistantId, observedStatus: row.status });
    return;
  }

  // Reconstruct the turn to fold (R_{n-1}), not the just-completed one.
  const turnMessages = await compactionRepo.findTurnMessages(taskId, turnToFold);
  if (!turnMessages) {
    const err = new Error(`turn messages not found for turnToFold=${turnToFold}`);
    await compactionJobRepo.markFailed(row, err);
    logger.warn("compaction.fold_turn_missing", { taskId, assistantId, turnToFold });
    return;
  }

  const turn = pickTurnUserAndAssistant(turnMessages);
  if (!turn) {
    const err = new Error("turn missing user or assistant message");
    await compactionJobRepo.markFailed(row, err);
    logger.warn("compaction.fold_turn_malformed", {
      taskId,
      assistantId,
      turnToFold,
      messageCount: turnMessages.length,
      roles: turnMessages.map((m) => m.role),
    });
    return;
  }

  const prevSummary = await compactionRepo.findLatestReadySummary(taskId);

  // ─── 5. Fold the turn into the rolling summary (never throws by contract) ─
  let result;
  try {
    result = await foldTurnIntoSummary({
      deps,
      assistantId: turnToFold,
      prevPayload: prevSummary?.payload ?? null,
      newTurn: turn,
    });
  } catch (err) {
    const error = err instanceof Error ? err : new Error(String(err));
    await compactionJobRepo.markFailed(row, error);
    logger.error("compaction.fold_unexpected_throw", { taskId, assistantId, error });
    throw error;
  }

  // ─── 6. Atomic commit — new rolling generation, anchored at the folded turn ─
  try {
    await compactionRepo.commitSummary(taskId, {
      jobRow: row,
      summary: {
        assistantId: turnToFold,
        payload: result.payload,
        fallbackTier: result.fallbackTier,
      },
    });
    logger.info("compaction.fold_completed", {
      taskId,
      assistantId,
      turnToFold,
      tier: result.fallbackTier,
      touchedCount: result.payload.touched.length,
      summaryChars: result.payload.summary.length,
    });
  } catch (err) {
    const error = err instanceof Error ? err : new Error(String(err));
    await compactionJobRepo.markFailed(row, error);
    logger.error("compaction.fold_commit_failed", { taskId, assistantId, error });
    throw error;
  }
}

// ===========================================================================
// Pure worker helper
//
// Turn reconstruction. Pure (no IO), so unit-tested directly. A job-side concern
// (assembling a `Turn` from repo-read messages) — not part of the pure `turn/`
// fold, which already takes a ready `Turn`.
// ===========================================================================

/**
 * Pick `{user, assistant}` out of `findTurnMessages`'s returned
 * `[prev?, target_assistant]` array. Returns `null` when the target turn has
 * no preceding user (first turn started without a user, or a chained-assistant
 * /tool-only prev). Worker treats null as permanent failure.
 *
 * Contract: `messages` is structured by `findTurnMessages` as either
 * `[assistant]` (length 1) or `[prev, assistant]` (length 2). The assistant
 * is ALWAYS the last element. Picking the assistant by position (not by
 * `.find()` on role) makes us robust to a `prev` that's also `assistant`
 * (chained turn) — in that case the user check below returns null cleanly.
 */
export function pickTurnUserAndAssistant(messages: readonly ZapvolMessage[]): Turn | null {
  if (messages.length === 0) return null;
  const assistant = messages[messages.length - 1];
  if (assistant.role !== "assistant") return null;
  // Pair only when prev exists AND is a user. Tool / nudge / assistant prev
  // can't anchor an extraction turn — treat as malformed and skip.
  const prev = messages.length >= 2 ? messages[messages.length - 2] : null;
  if (!prev || prev.role !== "user") return null;
  return {
    user: prev as Extract<ZapvolUIMessage, { role: "user" }>,
    assistant: assistant as Extract<ZapvolUIMessage, { role: "assistant" }>,
  };
}
