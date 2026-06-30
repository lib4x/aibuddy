/**
 * Segmented compaction driver (V2) — compress the just-completed turn on its own.
 * NOT a summarized: "summarize" is the rolling accumulate-into-Σ operation; segmented has no
 * accumulator, so this is a standalone segmented compaction.
 *
 * Contrast with the rolling driver (`../v1/turn-job.ts`):
 *   - **No ordering chain.** Each turn is compacted INDEPENDENTLY (`prevPayload =
 *     null`), so there is no `findPrevAssistantId` / `job(prev) ready` gate and no
 *     `DeferredSummarizeError`. Compactions are embarrassingly parallel and never block.
 *   - **No `prevSummary` load.** The compaction input is this turn alone → cheaper,
 *     more focused, and drift-free (a turn's summary is written once, never
 *     recompressed).
 *
 * Everything else is reused: the same `(taskId, assistantId)` UNIQUE job row is
 * the idempotency lock, the same `findTurnMessages` / `pickTurnUserAndAssistant`
 * reconstruction, the same `summarizeTurn` (in `mode: "segmented"` — a focused
 * single-turn prompt, not the rolling cumulative one), and the same `commitSummary`.
 *
 * Both engines write the same `{ summary, facts? }` payload shape; the semantic
 * difference is "this turn's outcome + facts" (V2) vs "cumulative narrative" (rolling).
 */

import type { FactEntry } from "@zapvol/common";

import { summarizeTurn, pickTurnUserAndAssistant, mergeFacts, factTopics } from "../turn";
import type { CompactionDeps } from "../types";

export interface RunSegmentedCompactionJobParams {
  taskId: string;
  assistantId: string;
  deps: CompactionDeps;
}

export async function runSegmentedCompactionJob(params: RunSegmentedCompactionJobParams): Promise<void> {
  const { taskId, assistantId, deps } = params;
  const { compactionRepo, compactionJobRepo, logger } = deps;

  if (!compactionRepo || !compactionJobRepo) {
    throw new Error("runSegmentedCompactionJob requires compactionRepo + compactionJobRepo in CompactionDeps");
  }

  // ─── 1. Acquire job row (idempotency lock) ─────────────────────────────
  const row = await compactionJobRepo.upsertJob(taskId, assistantId);
  if (row.status === "ready") {
    logger.debug("compaction.segmented_already_ready", { taskId, assistantId });
    return;
  }

  // ─── 2. Claim the row (CAS) ────────────────────────────────────────────
  // No ordering check: segmented summarizes are independent (no cumulative chain).
  const claimed = await compactionJobRepo.markProcessing(row);
  if (!claimed) {
    logger.info("compaction.segmented_claim_lost", { taskId, assistantId, observedStatus: row.status });
    return;
  }

  // ─── 3. Reconstruct the just-completed turn ────────────────────────────
  const turnMessages = await compactionRepo.findTurnMessages(taskId, assistantId);
  if (!turnMessages) {
    const err = new Error(`turn messages not found for assistantId=${assistantId}`);
    await compactionJobRepo.markFailed(row, err);
    logger.warn("compaction.segmented_turn_missing", { taskId, assistantId });
    return;
  }

  const turn = pickTurnUserAndAssistant(turnMessages);
  if (!turn) {
    const err = new Error("turn missing user or assistant message");
    await compactionJobRepo.markFailed(row, err);
    logger.warn("compaction.segmented_turn_malformed", {
      taskId,
      assistantId,
      roles: turnMessages.map((m) => m.role),
    });
    return;
  }

  // ─── 4. Load existing fact topics (read-only key-alignment) ────────────
  // Same query the read path uses (`findSummariesUpTo` + `mergeFacts`), run at write time
  // to feed the model the `category:topic` keys already in the store so it REUSES them
  // instead of guessing — the topic-drift fix. READ-ONLY: we never rewrite prior entries,
  // so drift-freeness holds. NON-BLOCKING: reads whatever is committed now (segmented has
  // no ordering chain); an uncommitted recent turn just means one possibly-new key, healed
  // by downstream merge. `assistantId` (current, uncommitted) bounds it to PRIOR turns.
  const priorSummaries = await compactionRepo.findSummariesUpTo(taskId, assistantId);
  const existingFacts = priorSummaries.reduce<FactEntry[]>((acc, s) => mergeFacts(acc, s.payload.facts ?? []), []);
  const existingTopics = factTopics(existingFacts);

  // ─── 5. Compact THIS turn alone (never throws by contract) ─────────────
  // `mode: "segmented"` + `prevPayload: null` → focused single-turn prompt; existingTopics
  // is read-only alignment, not an accumulator (see header).
  let result;
  try {
    result = await summarizeTurn({ deps, assistantId, prevPayload: null, newTurn: turn, mode: "segmented", existingTopics });
  } catch (err) {
    const error = err instanceof Error ? err : new Error(String(err));
    await compactionJobRepo.markFailed(row, error);
    logger.error("compaction.segmented_compact_threw", { taskId, assistantId, error });
    throw error;
  }

  // ─── 6. Atomic commit — one segmented generation, anchored at this turn ──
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
    logger.info("compaction.segmented_completed", {
      taskId,
      assistantId,
      tier: result.fallbackTier,
      factsCount: result.payload.facts?.length ?? 0,
      summaryChars: result.payload.summary.length,
    });
  } catch (err) {
    const error = err instanceof Error ? err : new Error(String(err));
    await compactionJobRepo.markFailed(row, error);
    logger.error("compaction.segmented_commit_failed", { taskId, assistantId, error });
    throw error;
  }
}
