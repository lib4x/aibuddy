/**
 * L3 — compaction levers (the PURE ones) + the restore projection.
 *
 * A lever reduces a part and yields a `SnapshotEntry` the caller stores (keyed by the part's
 * `addressKey`) plus the reduced part to apply. This file holds the levers that need NO deps / no
 * LLM, so they are pure + fully testable:
 *
 *   - `dropToPointer` (R2) — free, lossless: replace an addressable part with a recovery-pointer
 *     placeholder (`view_tool_call` / `view_turn`). The raw stays in immutable `task_message`.
 *   - `restore` — Phase-1 of `derive`: apply the advancing summary (collapse its covered prefix)
 *     + swap in every stored per-part form. Pure over `(parts, store)`.
 *
 * DEFERRED to L4/L6 (they need `CompactionDeps` — model + tool compactors — so they cannot be
 * pure here): `shrink` (trim via the tool's deterministic compactor / llm via `ToolCompactor`) and
 * `advanceSummary` (mint the next summary generation via the summarize LLM). Those adapt existing
 * machinery and land where deps are threaded.
 */

import { isPathFilePart } from "@zapvol/common";

import { estimateTokens } from "../utils/messages";
import { addressKey, type PartMessage, type UIPart } from "./part-message";
import type { SnapshotEntry, SnapshotStore, SummarySnapshot } from "./snapshot-store";

/** What a lever yields: the reduced part to apply + the entry to store (keyed by the part address). */
export interface LeverResult {
  part: UIPart;
  snapshot: SnapshotEntry;
}

/**
 * R2 — drop an addressable part to a recovery pointer. Free + lossless: the raw is untouched in
 * `task_message`, reachable via the emitted hint. Caller stores the snapshot at the part's
 * `addressKey` and swaps in `result.part`. Only for `tool` / `content` parts (`position` parts are
 * never individually targeted); a whole-turn drop is a separate span lever (deferred).
 */
export function dropToPointer(pm: PartMessage): LeverResult {
  const recover =
    pm.address.by === "tool"
      ? `view_tool_call("${pm.address.toolCallId}")`
      : pm.turnId
        ? `view_turn("${pm.turnId}")`
        : "(in-flight — not yet recoverable)";
  const part = { type: "text", text: `[dropped from context to save space — recover with ${recover}]` } as UIPart;
  return {
    part,
    snapshot: {
      kind: "part",
      method: "drop",
      part,
      rawTokens: pm.tokens,
      reducedTokens: estimateTokens(part),
    },
  };
}

/**
 * A HISTORICAL part carrying heavy INLINE media binary worth stripping — an image, or any non-path
 * `file` part (audio / video / PDF / … uploaded inline as a data-url). A PATH-form file part is
 * EXCLUDED (`isPathFilePart`): it's tiny and its `path` is a re-readable handle, so keeping it costs
 * nothing and stripping it would strand the reference. We deliberately do NOT reuse token-utils'
 * `looksLikeImagePart` — it treats EVERY `file` part as media, including path-files, which we must
 * keep. Inline media (data-url) has no recovery handle, so stripping it IS lossy — acceptable for a
 * completed turn (the current turn's media is preserved; re-sending old binary every turn is waste).
 */
function isStrippableMedia(part: UIPart): boolean {
  if (isPathFilePart(part)) return false; // keep path refs (small + re-readable via read_file)
  const p = part as { type?: string; mediaType?: string; media_type?: string; url?: string };
  // A file/image part whose `url` is a remote (http/https) reference is a tiny, re-fetchable
  // handle — like a path ref, keep it: stripping saves ~nothing (the payload is just the URL)
  // and strands the recovery link. Only INLINE binary (data: URL) is the re-send waste we target.
  if (typeof p.url === "string" && /^https?:\/\//i.test(p.url)) return false;
  if (p.type === "image" || p.type === "file") return true; // inline image OR non-path file (any mediaType)
  const mt = p.mediaType ?? p.media_type;
  return typeof mt === "string" && mt.startsWith("image/"); // stray image-typed part
}

/**
 * Historical-media strip (Hermes §10 layer-4, realized as a v3 R2 specialization). Media parts are
 * position-addressed → NEVER compaction candidates → v3 would otherwise re-send every historical
 * screenshot / inline file at full cost on every turn, unbounded. Replace the binary of each
 * strippable media part in a COMPLETED turn (`turnId !== null`) with a small text placeholder; the
 * current turn's media (`turnId === null`, the in-flight user input) is untouched, so the agent
 * still sees what was just sent. Unconditional + free (deterministic, no LLM) — pre-latest media is
 * re-sendable waste. Recompute tokens so the budget measure reflects the drop.
 *
 * Scope guards:
 *   - Path-form file parts are kept (see `isStrippableMedia` — path is a re-readable handle).
 *   - COUPLED parts (signed-reasoning assistant turn) are left as-is — mutating one would orphan the
 *     thinking signature (same guard as `dropToPointer`).
 *   - At STEP (model source) every `turnId` is null → this is a no-op; it is a preflight optimization
 *     (the step view already ran through preflight's strip).
 */
export function stripHistoricalMedia(parts: PartMessage[]): PartMessage[] {
  return parts.map((pm) => {
    if (pm.turnId === null || pm.coupled || !isStrippableMedia(pm.part)) return pm;
    const placeholder = { type: "text", text: "[earlier media omitted to save context]" } as UIPart;
    return { ...pm, part: placeholder, tokens: estimateTokens(placeholder) };
  });
}

/**
 * Phase-1 RESTORE (pure): reconstitute "where we left off" over the raw parts.
 *   1. If an advancing summary exists, collapse its covered prefix into one summary part.
 *   2. Swap in every stored per-part reduced form (trim / llm / drop) by `addressKey`.
 * Unconditional — restoring all stored forms is always safe (compaction is monotonic). Only after
 * this does `derive` measure budget. Synthetic summary parts + un-stored parts pass through as-is.
 */
export function restore(parts: PartMessage[], store: SnapshotStore): PartMessage[] {
  const summary = store.latestSummary();
  const collapsed = summary ? applySummary(parts, summary) : parts;
  return collapsed.map((pm) => {
    const snap = store.get(addressKey(pm.address));
    if (snap?.kind === "part") return { ...pm, part: snap.part, tokens: snap.reducedTokens };
    return pm;
  });
}

/**
 * Replace `parts[0...boundary]` with one summary part, where `boundary` is the part whose
 * `addressKey` equals `summary.coverage`. If the boundary isn't found (shouldn't happen — summaries
 * are minted/applied at preflight over the stable raw source), skip defensively.
 */
function applySummary(parts: PartMessage[], summary: SummarySnapshot): PartMessage[] {
  const idx = parts.findIndex((pm) => addressKey(pm.address) === summary.coverage);
  if (idx < 0) return parts;
  return [makeSummaryPart(summary.content, summary.reducedTokens), ...parts.slice(idx + 1)];
}

/**
 * The `## Task Context` framing header prepended to the rendered summary — the SAME minimal framing
 * v1 uses (`renderRollingSummary`): it marks the block as compacted history / background, not the
 * latest instruction, while the actual "respond to the newest message" cue is structural (the
 * current user turn sits at the tail, after this head block). The project deliberately does NOT use
 * Hermes-style heavy handoff framing (END-marker / "latest WINS") — keep parity with v1, not Hermes.
 * Stored summary content stays headerless (like v1's `payload.summary`); the header is a RENDER-time
 * concern, added here and stripped back off when a prior summary is folded (see summarizer).
 */
export const TASK_CONTEXT_HEADER = "## Task Context";

/**
 * The synthetic head part that stands for a covered prefix. Always position-addressed at the head
 * (never a store key) and role `user` (compacted history = context, not constitution — matches
 * `feedback_compaction_prefix_role`). Shared by `restore` (applying a stored summary) and the floor
 * (`advanceSummary` in `derive`). `tokens` is the summarizer's estimate of `content`; the small
 * header overhead is added so the budget measure stays honest.
 */
export function makeSummaryPart(content: string, tokens: number): PartMessage {
  const text = `${TASK_CONTEXT_HEADER}\n\n${content}`;
  const headerTokens = estimateTokens({ type: "text", text: `${TASK_CONTEXT_HEADER}\n\n` } as UIPart);
  return {
    address: { by: "position", at: "0:0" },
    role: "user",
    turnId: null,
    tokens: tokens + headerTokens,
    part: { type: "text", text } as UIPart,
  };
}
