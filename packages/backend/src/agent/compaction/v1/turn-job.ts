/**
 * Turn-end rolling summarization job — the driver that summarizes the previous completed turn
 * into the rolling summary and persists it. Environment-agnostic worker body.
 *
 * Both the server's BullMQ worker (`apps/server/src/jobs/compaction-summarize-worker.ts`)
 * and the desktop's inline queue closure (`apps/desktop/src/main/handlers/agent-handler.ts`)
 * call `runCompactionJob` with their respective `CompactionDeps`. Server gets PG
 * repos + BullMQ retry; desktop gets SQLite repos + best-effort inline run.
 *
 * Pipeline:
 * 1. Acquire job row (UNIQUE = idempotency lock)
 * 2. Eager summarize-self — summarize the JUST-completed turn (`assistantId` = R_n) into its
 *    own generation, anchor=R_n. Recency protection lives in the READ path
 *    (`buildTurnInput` keeps the recent turn raw via `pickReadAnchor`), NOT here.
 * 3. Ordering check — to summarize R_n incrementally we need the summary covering its
 *    predecessor: require job(prev) `ready`. First turn (prev=null) has no dep.
 * 4. Reconstruct R_n itself + load the prior rolling summary (covers prev)
 * 5. `summarizeTurn` (incremental narrative summarization)
 * 6. Atomic commit via `compactionRepo.commitSummary`, anchored at R_n
 *
 * Why eager (not the old one-turn-delay summarize of R_{n-1}): writing every turn at
 * its own onFinish gives each summarize a FULL next turn of wall-clock to land before
 * it's needed as the live read anchor (R_n only becomes the anchor once it slides
 * out of the read-path recency window, ~one turn later). Async summarization lag and recency
 * are both absorbed by the read path — see `build-turn-input.ts` / `pickReadAnchor`.
 *
 * On ordering deferral: throws `DeferredSummarizeError`. Callers that have
 * retry semantics (BullMQ) recover; callers that don't (inline) log and drop.
 *
 * Turn reconstruction (`pickTurnUserAndAssistant`) is shared with the segmented
 * driver, so it lives in the engine-agnostic `../turn` (reconstruct → summarize).
 */

import { summarizeTurn } from "./summarize";
import { pickTurnUserAndAssistant } from "./reconstruct";
import type { CompactionDeps } from "../types";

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
export class DeferredSummarizeError extends Error {
  constructor(prevAssistantId: string) {
    super(`summarize deferred — waiting on prev assistantId=${prevAssistantId}`);
    this.name = "DeferredSummarizeError";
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
    logger.debug("compaction.summarize_already_ready", { taskId, assistantId });
    return;
  }

  // ─── 2. Ordering check — summarize-self needs the predecessor's summary ─────
  // We summarize the JUST-completed turn (R_n = `assistantId`) itself, anchor=R_n.
  // To summarize it incrementally we need the rolling summary covering its predecessor
  // R_{n-1} — written by job(R_{n-1}). First turn (prev=null) has no dep.
  //
  // Defer ONLY while the predecessor is still in flight (missing / pending /
  // processing). A `failed` predecessor will NEVER become `ready` (malformed turn
  // — see pickTurnUserAndAssistant — or retries exhausted), so blocking on it would
  // freeze the entire downstream summarize chain forever and let the read window grow
  // unbounded. Instead proceed and summarize R_n against the latest committed summary
  // (step 4 loads it via findLatestSummary), accepting a one-turn gap over the
  // failed turn rather than a permanent stall.
  const prev = await compactionRepo.findPrevAssistantId(taskId, assistantId);
  if (prev) {
    const prevJob = await compactionJobRepo.findJobByAssistantId(taskId, prev);
    const prevInFlight = !prevJob || prevJob.status === "pending" || prevJob.status === "processing";
    if (prevInFlight) {
      await compactionJobRepo.markPending(row);
      logger.info("compaction.summarize_deferred_prev_not_ready", {
        taskId,
        assistantId,
        prev,
        prevStatus: prevJob?.status ?? "missing",
      });
      throw new DeferredSummarizeError(prev);
    }
    if (prevJob.status === "failed") {
      logger.warn("compaction.summarize_prev_failed_proceeding", {
        taskId,
        assistantId,
        prev,
      });
    }
  }

  // ─── 3. Claim the row (CAS) + reconstruct working state ────────────────
  const claimed = await compactionJobRepo.markProcessing(row);
  if (!claimed) {
    // Another worker (or our prior crashed self that BullMQ now retried)
    // already holds the lock. Bail out — the other worker will commit, or
    // BullMQ's lock-expiry will requeue if it crashed.
    logger.info("compaction.summarize_claim_lost", { taskId, assistantId, observedStatus: row.status });
    return;
  }

  // Reconstruct the just-completed turn (R_n) — the one we summarize.
  const turnMessages = await compactionRepo.findTurnMessages(taskId, assistantId);
  if (!turnMessages) {
    const err = new Error(`turn messages not found for assistantId=${assistantId}`);
    await compactionJobRepo.markFailed(row, err);
    logger.warn("compaction.summarize_turn_missing", { taskId, assistantId });
    return;
  }

  const turn = pickTurnUserAndAssistant(turnMessages);
  if (!turn) {
    const err = new Error("turn missing user or assistant message");
    await compactionJobRepo.markFailed(row, err);
    logger.warn("compaction.summarize_turn_malformed", {
      taskId,
      assistantId,
      messageCount: turnMessages.length,
      roles: turnMessages.map((m) => m.role),
    });
    return;
  }

  // Prior summary = latest committed generation. Normally that's exactly the
  // predecessor R_{n-1} (summarizes commit in turn order). If one or more recent turns
  // failed to summarize (step 2 proceeds past a `failed` predecessor), it's the newest
  // turn that DID commit — summarizing R_n onto it skips the failed turns' content,
  // the accepted cost of keeping the chain alive. Null on R_1 (empty summary).
  const prevSummary = await compactionRepo.findLatestSummary(taskId);

  // ─── 4. Summarize the turn into the rolling summary (never throws by contract) ─
  let result;
  try {
    result = await summarizeTurn({
      deps,
      assistantId,
      prevPayload: prevSummary?.payload ?? null,
      newTurn: turn,
    });
  } catch (err) {
    const error = err instanceof Error ? err : new Error(String(err));
    await compactionJobRepo.markFailed(row, error);
    logger.error("compaction.summarize_unexpected_throw", { taskId, assistantId, error });
    throw error;
  }

  // ─── 5. Atomic commit — new rolling generation, anchored at the summarized turn ─
  try {
    await compactionRepo.commitSummary(taskId, {
      jobRow: row,
      summary: {
        assistantId,
        payload: result.payload,
        fallbackTier: result.fallbackTier,
        inputTokens: result.inputTokens,
        outputTokens: result.outputTokens,
        cachedInputTokens: result.cachedInputTokens,
        modelId: result.modelId,
      },
    });
    logger.info("compaction.summarize_completed", {
      taskId,
      assistantId,
      tier: result.fallbackTier,
      summaryChars: result.payload.summary.length,
    });
  } catch (err) {
    const error = err instanceof Error ? err : new Error(String(err));
    await compactionJobRepo.markFailed(row, error);
    logger.error("compaction.summarize_commit_failed", { taskId, assistantId, error });
    throw error;
  }
}
