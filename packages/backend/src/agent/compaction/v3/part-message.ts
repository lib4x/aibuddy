/**
 * PartMessage — the canonical, content-addressed working representation for v3 compaction.
 *
 * A conversation is a flat, ordered `PartMessage[]`. Each element is ONE message part
 * (a text block, a tool call+result, a reasoning block, a file, …) wrapped with a
 * **content-addressed `PartAddress`** so it can be located identically whether the source was a
 * UIMessage (turn-start, has ids) or a ModelMessage (mid-step, ids re-minted). The address —
 * not the message id, not the array position — is the identity. That source-independence is
 * what lets one compaction operation run at every checkpoint (see v3/DESIGN.md).
 *
 * Addressing schemes (`PartAddress.by`, NOT the part's `part.type`):
 *   - `tool`     — a tool call/result, addressed by the SDK's stable `toolCallId`.
 *   - `content`  — a substantial text block, addressed by a canonical-content hash.
 *   - `position` — everything else (short text, reasoning, file, step-start), addressed by
 *                  position. NEVER a compaction target: too small to bother, or carrying provider
 *                  coupling (reasoning signatures) that forbids addressing it in isolation.
 *
 * BACKEND-ONLY (compaction is a `@zapvol/backend` concern — server + desktop-main, both Node), so
 * `hashText` uses `node:crypto`. It lives here, next to `reconstruct.ts`, rather than in
 * `@zapvol/common`, because the frontend / bua never use it — it fails common's "shared by all"
 * test and must not pull `node:crypto` into any browser bundle.
 */

import { createHash } from "node:crypto";

import { isToolUIPart, type DynamicToolUIPart, type ToolUIPart, type UIMessage } from "ai";

/**
 * One message part, as produced by the AI SDK (text | tool | reasoning | file | step-start | …).
 * `UIMessage["parts"][number]` with default generics omits tool parts, so union them back in.
 */
export type UIPart = UIMessage["parts"][number] | ToolUIPart | DynamicToolUIPart;

/**
 * Address of a part — HOW to LOCATE it, not the part's kind. `addressKey(address)` is the map key.
 * `by` is the ADDRESSING SCHEME, NOT the part's nature (`part.type`): a short text part is a text
 * part but is addressed `by: "position"`, not `by: "content"`.
 *
 * Semantics — the contract the rest of v3 relies on:
 *   - `tool`     — SOURCE-INDEPENDENT + UNIQUE. `toolCallId` is SDK-stable and survives the
 *                  ModelMessage round-trip, so the same call addresses identically from any source.
 *   - `content`  — SOURCE-INDEPENDENT but NOT injective. Keyed by canonical-content hash: the same
 *                  content always yields the same address (the cross-source invariant), and two
 *                  DISTINCT parts with identical content share ONE address (by design — dedup). A
 *                  Map keyed by address must therefore expect one key → many parts.
 *   - `position` — an address, but NOT a stable identity and NOT source-independent. `at` is the
 *                  part's position in THE CURRENT reconstruction only; it changes across sources /
 *                  reconstructions. Position-addressed parts are NEVER compaction targets and NEVER
 *                  addressed across sources — `at` exists solely to keep addressKeys distinct within
 *                  a single pass. Do NOT compare `position` addresses across reconstructions.
 */
export type PartAddress =
  | { by: "tool"; toolCallId: string }
  | { by: "content"; hash: string }
  | { by: "position"; at: `${number}:${number}` };

/** A part plus its addressing/scoping envelope. `part` is the SDK part, never re-interpreted. */
export interface PartMessage {
  /** Content-addressed identity — how compaction locates this part across sources. */
  address: PartAddress;
  role: "user" | "assistant";
  /**
   * The owning turn's assistant-message id, or `null` for the in-flight current turn (whose
   * assistant id is not assigned until the turn ends). Used to summarize/recover at whole-turn scope
   * (text/reasoning) and to bridge to `view_turn(assistantId)`.
   */
  turnId: string | null;
  /** Estimated tokens of this part — the budget/measurement unit + the candidate gate below. */
  tokens: number;
  /** The SDK part itself. Content is never re-interpreted here, only re-organized/addressed. */
  part: UIPart;
  /**
   * True when this part shares an assistant message with a SIGNED reasoning block. Such a part must
   * not be DROPPED (removing a tool_use / mutating the turn would orphan the thinking signature the
   * provider validates); it may still be SHRUNK (shape-preserving, keeps the structure). Stamped at
   * reconstruct, where message boundaries + the signature are visible.
   */
  coupled?: boolean;
}

/**
 * Text parts below this token count are addressed `by: "position"` instead of `by: "content"`.
 * Short strings ("ok", "continue", "yes") collide under hashing AND are never worth compacting,
 * so keeping them off content-addressing avoids hash collisions on parts we never touch.
 */
export const ADDRESS_CANDIDATE_MIN_TOKENS = 300;

/**
 * Canonicalize text for content hashing — idempotent (`f(f(x)) === f(x)`). Normalizes the
 * whitespace jitter introduced by the UIMessage↔ModelMessage round-trip so the same logical
 * text hashes identically from either source. Deliberately minimal (newlines + trim); structural
 * differences (adjacent-text merging) are handled at reconstruction, not here. The round-trip
 * fidelity test (v3 L1) is the arbiter of whether this is sufficient.
 */
export function canonicalizeText(text: string): string {
  return text.replace(/\r\n?/g, "\n").trim();
}

/**
 * Content hash of a text block — sha256 truncated to 16 hex chars (64-bit; ample for a
 * conversation's part count, non-adversarial). It is a cache/address key, not a security
 * primitive. Canonicalizes internally so callers cannot forget.
 */
export function hashText(text: string): string {
  return createHash("sha256").update(canonicalizeText(text)).digest("hex").slice(0, 16);
}

/**
 * Derive the address for a part — CLASSIFIES the addressing scheme and COMPUTES the address
 * (a real computation, not a projection):
 *   - tool part          → `by: "tool"` (toolCallId)
 *   - text ≥ MIN tokens   → `by: "content"` (content hash)
 *   - everything else     → `by: "position"` (`at`, e.g. `${msgIdx}:${partIdx}`)
 *
 * `tokens` is supplied by the caller (backend token estimator) so this stays pure. `at` is the
 * positional key used for position-addressed parts (short text / reasoning / file / step-start).
 */
export function deriveAddress(part: UIPart, tokens: number, at: `${number}:${number}`): PartAddress {
  // `isToolUIPart` covers BOTH static (`tool-*`) and dynamic (`dynamic-tool`) parts at runtime,
  // and both variants carry `toolCallId`.
  if (isToolUIPart(part)) return { by: "tool", toolCallId: part.toolCallId };
  if (part.type === "text" && tokens >= ADDRESS_CANDIDATE_MIN_TOKENS) {
    return { by: "content", hash: hashText(part.text) };
  }
  return { by: "position", at };
}

/** Stable string key for an address — used as the key in replay/store maps. Total over the union. */
export function addressKey(address: PartAddress): string {
  switch (address.by) {
    case "tool":
      return `t:${address.toolCallId}`;
    case "content":
      return `c:${address.hash}`;
    case "position":
      return `p:${address.at}`;
  }
}
