/**
 * Rolling-summary prefix builder (V6 read path) — produces:
 *
 *   [system: Task Context — rendered rolling summary]
 *   [raw window — every completed turn AFTER the rolling anchor, verbatim]
 *   [tail — current user msg + any in-flight]
 *
 * Everything THROUGH the rolling anchor is represented by the Task Context
 * block; the raw window is what the rolling summary hasn't folded yet (the
 * recent turn(s) kept verbatim — recency protection + async-fold lag buffer).
 * Older raw is reachable via `view_turn(assistantId)` / `view_tool(toolCallId)`.
 *
 * Returns `TurnInput { modelMessages }`.
 *
 * See `.claude/design/compaction-v6-rolling.md` §4.
 */

import type { ModelMessage } from "ai";

import { asUIMessages, type ZapvolMessage } from "@zapvol/common";

import type { Logger } from "../../../logger";
import type { CompactionDeps, TurnInput } from "../types";
import { toModelMessages } from "../utils/messages";
import { computeBudget } from "./budget";
import { TAIL_OFFLOAD_RATIO } from "./config";
import { renderRollingSummary } from "./format-context";
import { offloadHugeUserTexts } from "./user-input/offload-tail";

export async function buildTurnInput(messages: ZapvolMessage[], deps: CompactionDeps): Promise<TurnInput> {
  const log = deps.logger.child({ module: "compaction-prefix" });

  // ─── 1. Load latest rolling summary → render Task Context ──────────────
  // Rolling is an enhancement layer — only the main agent wires compactionRepo
  // (via the composition root). Isolated paths (subagent / chat / benchmark /
  // unit tests) run without it and must still get a valid prefix — just the raw
  // window + tail, no Task Context. Degrade gracefully; do NOT throw —
  // subagents legitimately have no rolling summary and must not inherit the
  // parent task's history.
  const rolling = deps.compactionRepo ? await deps.compactionRepo.findLatestReadySummary(deps.taskId) : null;
  const taskContext = rolling ? renderRollingSummary(rolling.payload) : "";

  // ─── 2. Raw window = messages AFTER the rolling anchor ─────────────────
  // The anchor (= lastFoldedAssistantId) is covered by the summary, so the
  // window starts at the message after it. No rolling → all messages are raw
  // (cold start / before the first fold). A dangling anchor (append-only means
  // this shouldn't happen) falls back to all-raw — defensive, never throws.
  const rawWindow = sliceRawWindow(messages, rolling?.assistantId ?? null, deps.taskId, log);

  // ─── 3. Tail offload — large user paste → file ─────────────────────────
  const { trigger } = computeBudget(deps);
  const tailBudget = Math.floor(trigger * TAIL_OFFLOAD_RATIO);
  const offloaded = await offloadHugeUserTexts(rawWindow, deps, tailBudget);

  // ─── 4. Assemble [Task Context] + [raw window] ─────────────────────────
  // asUIMessages narrows ZapvolMessage[] → ZapvolUIMessage[] (drops meta).
  const conversationMessages = await toModelMessages(asUIMessages(offloaded));
  const modelMessages: ModelMessage[] = taskContext
    ? [{ role: "system", content: taskContext }, ...conversationMessages]
    : conversationMessages;

  log.info("compaction.prefix_built", {
    taskId: deps.taskId,
    rollingAnchor: rolling?.assistantId ?? null,
    taskContextChars: taskContext.length,
    rawWindowMessages: offloaded.length,
  });

  return { modelMessages };
}

// ============================================================================
// Helpers
// ============================================================================

/**
 * Slice the raw window — all non-meta messages after the rolling anchor.
 *
 * - `anchor === null` → all non-meta messages (no fold yet).
 * - anchor found → everything strictly after it (the anchor turn is folded).
 * - anchor missing → fall back to all non-meta + warn (dangling reference).
 */
function sliceRawWindow(
  messages: readonly ZapvolMessage[],
  anchor: string | null,
  taskId: string,
  log: Logger,
): ZapvolMessage[] {
  const nonMeta = messages.filter((m) => m.role !== "meta");
  if (!anchor) return nonMeta;

  const idx = messages.findIndex((m) => m.id === anchor);
  if (idx === -1) {
    log.warn("compaction.rolling_anchor_missing", { taskId, anchor });
    return nonMeta;
  }
  return messages.slice(idx + 1).filter((m) => m.role !== "meta");
}
