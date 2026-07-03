/**
 * Rolling-summary prefix builder — the `turn` engine's turn-start read path (dir `v1/` is a
 * legacy codename; "rolling summary" here is the summarization mechanism, not the engine kind).
 * Produces:
 *
 *   [user: Task Context — rendered rolling summary]
 *   [raw window — every completed turn AFTER the rolling anchor, verbatim]
 *   [tail — current user msg + any in-flight]
 *
 * Everything THROUGH the rolling anchor is represented by the Task Context
 * block; the raw window is the recent turn(s) kept verbatim. Recency protection
 * lives HERE (the read path), not in the summarization: writes are eager (every turn summarizes
 * itself, anchor=self), so `pickReadAnchor` deliberately selects a summary anchored
 * `keepRawTurns` turns back so the most-recent turn(s) stay raw — no duplication.
 * That same lagged selection absorbs async summarization lag (if the targeted generation
 * isn't committed yet, an older one is used and the window simply widens).
 * Older raw is reachable via `view_turn(assistantId)` / `view_tool_call(toolCallId)`.
 *
 * Returns `TurnInput { modelMessages }`.
 */

import type { ModelMessage } from "ai";

import { asUIMessages, type RollingSummary, type ZapvolMessage } from "@zapvol/common";

import { markTaskContextAnchor } from "../../model";
import { computeBudgetPolicy } from "../budget";
import { RAW_WINDOW_BUDGET_RATIO, RAW_WINDOW_KEEP_TURNS, TAIL_OFFLOAD_RATIO } from "../config";
import { offloadHugeUserTexts } from "./offload-user-input";
import { pickReadAnchor } from "./read-window";
import type { CompactionDeps, TurnInput } from "../types";
import { sanitizeFileParts, sliceRawWindow, toModelMessages } from "../utils/messages";
import { renderRollingSummary } from "./format-context";

export async function buildTurnInput(messages: ZapvolMessage[], deps: CompactionDeps): Promise<TurnInput> {
  const log = deps.logger.child({ module: "compaction-v1" });

  // ─── 1. Pick the lagged read anchor → load that summary → Task Context ─
  // Rolling is an enhancement layer — only the main agent wires compactionRepo
  // (via the composition root). Isolated paths (subagent / chat / benchmark /
  // unit tests) run without it and must still get a valid prefix — just the raw
  // window + tail, no Task Context. Degrade gracefully; do NOT throw —
  // subagents legitimately have no rolling summary and must not inherit the
  // parent task's history.
  //
  // The anchor is chosen so the most-recent turn(s) stay raw even though their
  // generation may already be summarized (eager write): at least `keepRawTurns`
  // (floor), growing to fit `rawBudget` tokens so several small turns stay raw
  // (fewer Σ changes → rarer boundary cache miss). `null` anchor (all
  // completed turns fit raw / too few turns) → no summary, all raw.
  //
  // No sticky hysteresis here (unlike segmented's read path): rolling's Task Context is a
  // SINGLE bounded Σ row, so a held anchor would only stabilize the small ② breakpoint —
  // a marginal cross-turn cache win whose payoff doesn't clear the persistent machinery,
  // and unproven. Segmented uses hysteresis because its Task Context is a large, growing
  // assembled block where anchor stability is structural, not just a cache opt. Keep the
  // single-budget anchor (also the intended apples-to-apples line vs segmented's high water).
  const budget = computeBudgetPolicy(deps);
  let anchorTurnId: string | null = null;
  let rolling: RollingSummary | null = null;
  if (deps.compactionRepo) {
    const rawBudget = Math.floor(budget.trigger * RAW_WINDOW_BUDGET_RATIO);
    anchorTurnId = pickReadAnchor(messages, { keepRawTurns: RAW_WINDOW_KEEP_TURNS, rawBudget });
    if (anchorTurnId) rolling = await deps.compactionRepo.findSummaryAtOrBefore(deps.taskId, anchorTurnId);
  }
  const taskContext = rolling ? renderRollingSummary(rolling.payload) : "";

  // ─── 2. Raw window = messages AFTER the rolling anchor ─────────────────
  // The anchor (= lastSummarizedAssistantId) is covered by the summary, so the
  // window starts at the message after it. No rolling → all messages are raw
  // (cold start / before the first summarize). A dangling anchor (append-only means
  // this shouldn't happen) falls back to all-raw — defensive, never throws.
  const rawWindow = sliceRawWindow(
    messages,
    rolling?.assistantId ?? null,
    deps.taskId,
    log,
    "compaction.rolling_anchor_missing",
  );

  // ─── 3. Tail offload — large user paste → file ─────────────────────────
  const tailBudget = Math.floor(budget.trigger * TAIL_OFFLOAD_RATIO);
  const offloaded = await offloadHugeUserTexts(rawWindow, deps, tailBudget);

  // ─── 4. Assemble [Task Context] + [raw window] ─────────────────────────
  // asUIMessages narrows ZapvolMessage[] → ZapvolUIMessage[] (drops meta).
  // Task Context is a **user** message, NOT system: it's compacted conversation
  // history (what happened), not constitution (the agent's rules — that's the
  // top-level `instructions`). Stuffing history into system mis-categorises it as
  // authoritative directive. (Caching is NOT the reason to avoid system — the
  // system prompt is legitimately cached, the constitution's own breakpoint stays
  // valid regardless, and Task Context takes the same ② breakpoint either way; the
  // reason is purely semantic.) `markTaskContextAnchor` tags it so the cache-anchor
  // logic (`computeInnerAnchors`) locates it by marker rather than by role.
  // sanitizeFileParts: path-form file parts (sandbox uploads) → text references.
  // convertToModelMessages only understands url/data FileUIParts; a path-only part
  // would resolve to `data: undefined` and vanish at the model boundary. Converting
  // to a text reference keeps the file visible — the agent reads it via read_file
  // (bytes are seeded into the sandbox at run start by the orchestrator).
  const conversationMessages = await toModelMessages(asUIMessages(offloaded.map(sanitizeFileParts)));
  const modelMessages: ModelMessage[] = taskContext
    ? [markTaskContextAnchor({ role: "user", content: taskContext }), ...conversationMessages]
    : conversationMessages;

  log.info("compaction.prefix_built", {
    taskId: deps.taskId,
    targetAnchor: anchorTurnId,
    rollingAnchor: rolling?.assistantId ?? null,
    taskContextChars: taskContext.length,
    rawWindowMessages: offloaded.length,
  });

  return { modelMessages };
}
