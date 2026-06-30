/**
 * Turn reconstruction — assemble a `{ user, assistant }` `Turn` from the messages
 * a repo read returns. Pure (no IO), shared by BOTH job drivers (rolling
 * `runCompactionJob` + segmented `runSegmentedCompactionJob`), which is why it lives
 * in the engine-agnostic `turn/` home rather than beside either driver. It produces
 * the very `Turn` that `summarizeTurn` consumes — reconstruct → summarize.
 */

import type { ZapvolMessage, ZapvolUIMessage } from "@zapvol/common";

import type { Turn } from "../types";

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
