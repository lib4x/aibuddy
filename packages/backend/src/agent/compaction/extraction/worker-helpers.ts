/**
 * Pure helpers for the extraction worker — extracted so the server's BullMQ
 * job worker (apps/server) and the future desktop inline worker (apps/desktop)
 * share the same logic, and so the helpers can be unit-tested in backend's
 * vitest harness.
 */

import type {
  CompactionEntry,
  CompactionSupersession,
  RawSupersession,
  ZapvolMessage,
  ZapvolUIMessage,
} from "@zapvol/common";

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

/**
 * Stamp `byEntryId` on each raw supersession at commit time.
 *
 * Strategy: anchor every supersession in the batch to the first newly inserted
 * entry. If no new entries were inserted but supersessions exist (rare —
 * pure goal-abandonment turn), leave `byEntryId: null` so the DB row carries
 * the supersession-without-replacer semantics correctly.
 *
 * This is intentionally coarse — picking ONE anchor per batch loses some
 * fidelity (multi-entry turns might naturally have different supersession
 * authors), but the alternative (parse each supersession's reason for hints)
 * is brittle. M5 can revisit if benchmarks show signal loss.
 */
export function resolveSupersessions(
  raw: readonly RawSupersession[],
  inserted: readonly CompactionEntry[],
): CompactionSupersession[] {
  if (raw.length === 0) return [];
  const anchor = inserted[0]?.id ?? null;
  return raw.map((s) => ({
    entryId: s.entryId,
    byEntryId: anchor,
    reason: s.reason,
  }));
}
