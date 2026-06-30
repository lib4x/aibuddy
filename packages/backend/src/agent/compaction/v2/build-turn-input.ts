/**
 * V2 segmented read path — assemble the turn-start prefix from INDEPENDENT
 * segmented summaries (vs rolling's single cumulative Σ):
 *
 *   [user: Task Context — recent segmented summaries + dropped-turn index + merged visited]
 *   [raw window — most-recent completed turn(s), verbatim]
 *   [tail — current user msg + any in-flight]
 *
 * Two budget windows, both via the SHARED `countKeptRawTurns` core:
 *   1. `pickReadAnchor` (RAW budget) — which recent turns stay raw. Identical to
 *      rolling; recency protection is the same.
 *   2. summary window (`SUMMARY_WINDOW_BUDGET_RATIO`) — among turns ≤ the raw
 *      anchor, keep the newest segmented summaries verbatim; drop older ones to a
 *      deterministic index (still `view_turn`-recoverable).
 *
 * Returns `TurnInput { modelMessages }`. Pure-ish (one repo read).
 *
 * Segmented is the alternative implementation to rolling (selected via the injected
 * `compactionEngine: "segmented"`), differing only in the read window and the
 * per-turn write.
 */

import type { ModelMessage } from "ai";

import { asUIMessages, type ZapvolMessage } from "@zapvol/common";

import { markTaskContextAnchor } from "../../model";
import { computeBudgetPolicy } from "../budget";
import {
  DROPPED_INDEX_ENABLED,
  RAW_WINDOW_BUDGET_RATIO,
  RAW_WINDOW_BUDGET_RATIO_LOW,
  RAW_WINDOW_KEEP_TURNS,
  SUMMARY_WINDOW_BUDGET_RATIO,
  TAIL_OFFLOAD_RATIO,
} from "../config";
import { offloadHugeUserTexts } from "../offload-user-input";
import { countKeptRawTurns, pickStableReadAnchor } from "../read-window";
import type { CompactionDeps, TurnInput } from "../types";
import { estimateTokens, sanitizeFileParts, sliceRawWindow, toModelMessages } from "../utils/messages";
import { renderSegmentedContext } from "./format-context";

export async function buildTurnInput(messages: ZapvolMessage[], deps: CompactionDeps): Promise<TurnInput> {
  const log = deps.logger.child({ module: "compaction-v2" });
  const budget = computeBudgetPolicy(deps);

  // ─── 1. Coverage boundary — the raw/summary split ──────────────────────
  // coverageBoundaryId = the NEWEST COMMITTED segmented summary ≤ the picked anchor.
  // The raw window starts after IT (not after the picked anchor), so any recent turn
  // ≤ anchor whose summarize hasn't committed yet (async lag / out-of-order) stays raw
  // instead of vanishing from the prefix — this mirrors v1, which slices after the
  // committed summary's anchor. (Interior gaps from a PERMANENT mid-history summarize
  // failure aren't specially handled: segmented summarizes carry a heuristic floor so they
  // don't permanently fail, and the raw is always retrievable from task_message.)
  let coverageBoundaryId: string | null = null;
  let taskContext = "";
  if (deps.compactionRepo) {
    // Stable (hysteresis) anchor: hold the boundary across turns, advance in chunks only
    // when the raw window crosses the HIGH watermark — keeps the front Task Context block
    // byte-stable across turns so the ② turn-summary cache breakpoint keeps hitting.
    const rawBudgetHigh = Math.floor(budget.trigger * RAW_WINDOW_BUDGET_RATIO);
    const rawBudgetLow = Math.floor(budget.trigger * RAW_WINDOW_BUDGET_RATIO_LOW);
    const rawAnchorId = pickStableReadAnchor(messages, {
      keepRawTurns: RAW_WINDOW_KEEP_TURNS,
      rawBudgetHigh,
      rawBudgetLow,
    });

    if (rawAnchorId) {
      // Committed segmented summaries for turns ≤ the picked anchor, oldest→newest.
      // TODO(v2 perf): fetches ALL summaries ≤ anchor and re-merges visited every turn
      // → O(N²) over a long task. Fix = incremental cumulative aggregate at commit time
      // (like rolling's O(1) Σ). Deferred until post-A/B (the fix bounds breadcrumb
      // recall, which the A/B measures); only bites at ~100+ turns.
      const rows = await deps.compactionRepo.findSummariesUpTo(deps.taskId, rawAnchorId);
      if (rows.length > 0) {
        coverageBoundaryId = rows[rows.length - 1].assistantId; // newest committed → raw starts after it
        // ─── 2. Summary window — keep newest within SUMMARY budget, drop older ─
        const summaryBudget = Math.floor(budget.trigger * SUMMARY_WINDOW_BUDGET_RATIO);
        const tokensFromNewest = (i: number): number => estimateTokens(rows[rows.length - 1 - i].payload.summary);
        // floor 1: always render the most-recent segmented summary verbatim (recency),
        // even if it alone exceeds the budget; older ones drop to the index.
        const kept = countKeptRawTurns(rows.length, tokensFromNewest, { keepRawTurns: 1, rawBudget: summaryBudget });
        const splitIdx = rows.length - kept;
        const dropped = DROPPED_INDEX_ENABLED ? rows.slice(0, splitIdx) : [];
        taskContext = renderSegmentedContext(rows.slice(splitIdx), dropped);
      }
    }
  }

  // ─── 3. Raw window = messages after the committed coverage boundary ────
  const rawWindow = sliceRawWindow(messages, coverageBoundaryId, deps.taskId, log, "compaction.v2_raw_anchor_missing");

  // ─── 4. Tail offload — large user paste → file (shared) ────────────────
  const tailBudget = Math.floor(budget.trigger * TAIL_OFFLOAD_RATIO);
  const offloaded = await offloadHugeUserTexts(rawWindow, deps, tailBudget);

  // ─── 5. Assemble [Task Context] + [raw window] ─────────────────────────
  // Task Context is a **user** message, NOT system — see v1/build-turn-input for
  // the rationale (it's compacted history, not constitution). `markTaskContextAnchor`
  // tags it so `computeInnerAnchors` locates the ② cache anchor by marker, not role.
  // sanitizeFileParts: path-form file parts (sandbox uploads) → text references —
  // see v1/build-turn-input for the rationale (convertToModelMessages drops a
  // path-only FileUIPart). Bytes are seeded into the sandbox at run start; the
  // agent reads them via read_file.
  const conversationMessages = await toModelMessages(asUIMessages(offloaded.map(sanitizeFileParts)));
  const modelMessages: ModelMessage[] = taskContext
    ? [markTaskContextAnchor({ role: "user", content: taskContext }), ...conversationMessages]
    : conversationMessages;

  log.info("compaction.prefix_built_v2", {
    taskId: deps.taskId,
    coverageBoundary: coverageBoundaryId,
    taskContextChars: taskContext.length,
    rawWindowMessages: offloaded.length,
  });

  return { modelMessages };
}
