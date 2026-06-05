/**
 * Decision-log prefix builder — produces:
 *
 *   [system: Decision Context]
 *   [R_{n-1} raw — the last completed turn]
 *   [R_n in-progress — the tail (current user msg + any in-flight)]
 *
 * Everything older than R_{n-1} is **dropped from prefix** — the agent reaches
 * it via the `view_turn(assistantId)` tool using anchors emitted in the
 * decision context.
 *
 * Returns `LoopInput { modelMessages }` — the agent loop only needs the
 * assembled prompt; the decision-log strategy has no turn-replacement layer.
 */

import type { ModelMessage } from "ai";

import { asUIMessages, type ZapvolMessage } from "@zapvol/common";

import { computeBudget } from "../budget";
import { TAIL_OFFLOAD_RATIO } from "../config";
import type { CompactionDeps, LoopInput } from "../types";
import { offloadHugeUserTexts } from "../user-input/offload-tail";
import { toModelMessages } from "../utils/messages";
import { formatDecisionContext } from "./format-context";

export async function buildLoopInput(messages: ZapvolMessage[], deps: CompactionDeps): Promise<LoopInput> {
  if (!deps.compactionRepo) {
    throw new Error("buildLoopInput requires compactionRepo in CompactionDeps");
  }
  const log = deps.logger.child({ module: "compaction-prefix" });

  // ─── 1. Load active compaction entries → render decision context ───────
  const activeEntries = await deps.compactionRepo.findActiveEntries(deps.taskId);
  const decisionContext = activeEntries.length > 0 ? formatDecisionContext(activeEntries) : null;

  // ─── 2. Split: last complete turn (R_{n-1}) + tail (R_n in-progress) ──
  const { lastTurn, orphanAssistant, tail } = splitMessagesForPrefix(messages);

  // ─── 3. Tail offload — large user paste → file ─────────────────────────
  const { trigger } = computeBudget(deps);
  const tailBudget = Math.floor(trigger * TAIL_OFFLOAD_RATIO);
  const offloadedTail = await offloadHugeUserTexts(tail, deps, tailBudget);

  // ─── 4. Assemble [decision context] + [R_{n-1} raw] + [tail] ───────────
  // Three shapes:
  //   - lastTurn (user+assistant pair) → normal case
  //   - orphanAssistant (chained-assistant edge: prev message is also assistant,
  //     no paired user). Include the assistant alone so the model still sees its
  //     own most recent output. Without this, the entire prior history is invisible.
  //   - neither → first turn / messages empty (decision context + tail only)
  const uiMessages: ZapvolMessage[] = [];
  if (lastTurn) {
    uiMessages.push(lastTurn.user, lastTurn.assistant);
  } else if (orphanAssistant) {
    uiMessages.push(orphanAssistant);
  }
  uiMessages.push(...offloadedTail);

  // Convert UIMessages → ModelMessages, then prepend decision context as system.
  // asUIMessages narrows ZapvolMessage[] → ZapvolUIMessage[] (drops meta) so the
  // type satisfies toModelMessages's UIMessage constraint.
  const conversationMessages = await toModelMessages(asUIMessages(uiMessages));
  const modelMessages: ModelMessage[] = decisionContext
    ? [{ role: "system", content: decisionContext }, ...conversationMessages]
    : conversationMessages;

  log.info("compaction.prefix_built", {
    taskId: deps.taskId,
    activeEntries: activeEntries.length,
    decisionContextChars: decisionContext?.length ?? 0,
    lastTurnIncluded: lastTurn != null,
    tailMessages: offloadedTail.length,
    droppedOlderTurns: countOlderTurns(messages, lastTurn),
  });

  return { modelMessages };
}

// ============================================================================
// Helpers
// ============================================================================

/**
 * Split messages into "last complete user+assistant pair" (R_{n-1}) + tail
 * (any non-meta messages after R_{n-1}.assistant, typically the new user
 * message that started R_n).
 *
 * Meta messages (compact_boundary) are skipped — they don't enter the
 * LLM-facing prefix.
 *
 * Returns `lastTurn: null` for the first-ever-turn case (only a user msg in
 * messages, no completed turns yet).
 */
function splitMessagesForPrefix(messages: readonly ZapvolMessage[]): {
  /** Normal case: most recent (user, assistant) pair. */
  lastTurn: { user: ZapvolMessage; assistant: ZapvolMessage } | null;
  /**
   * Edge case: most recent assistant has NO paired user (chained-assistant
   * pattern, mid-turn-resume artifact, HITL-injected standalone assistant).
   * Include the assistant alone so the model still sees its most recent output.
   * Mutually exclusive with `lastTurn`.
   */
  orphanAssistant: ZapvolMessage | null;
  tail: ZapvolMessage[];
} {
  // Walk backwards: find the most recent assistant.
  let lastAssistantIdx = -1;
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role === "assistant") {
      lastAssistantIdx = i;
      break;
    }
  }
  if (lastAssistantIdx === -1) {
    // No assistant message yet — everything is tail (first turn starting).
    return { lastTurn: null, orphanAssistant: null, tail: messages.filter((m) => m.role !== "meta") };
  }

  // Find the user message paired with this assistant.
  let pairedUserIdx = -1;
  for (let i = lastAssistantIdx - 1; i >= 0; i--) {
    if (messages[i].role === "user") {
      pairedUserIdx = i;
      break;
    }
    if (messages[i].role === "assistant") {
      // Hit a prior assistant before finding a user — surface the target
      // assistant as orphan so the model still sees it.
      break;
    }
  }

  const tail = messages.slice(lastAssistantIdx + 1).filter((m) => m.role !== "meta");

  if (pairedUserIdx !== -1) {
    return {
      lastTurn: { user: messages[pairedUserIdx], assistant: messages[lastAssistantIdx] },
      orphanAssistant: null,
      tail,
    };
  }

  return {
    lastTurn: null,
    orphanAssistant: messages[lastAssistantIdx],
    tail,
  };
}

function countOlderTurns(
  messages: readonly ZapvolMessage[],
  lastTurn: { user: ZapvolMessage; assistant: ZapvolMessage } | null,
): number {
  if (!lastTurn) return 0;
  // Count completed assistant messages that aren't `lastTurn.assistant`.
  return messages.filter((m) => m.role === "assistant" && m.id !== lastTurn.assistant.id).length;
}
