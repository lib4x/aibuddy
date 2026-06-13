/**
 * Rolling fold (V6) — merge one completed turn into the cumulative rolling
 * summary payload. Replaces the decision-log `extractCompactionEntries`.
 *
 * Two legs (per V6 §3.1):
 *   - **Deterministic `touched` map** — extracted from the turn's tool calls.
 *     Drift-free, zero-LLM, runs unconditionally. The anti-re-exploration leg;
 *     each entry carries a `view_turn(assistantId)` recovery anchor.
 *   - **Narrative `summary`** — the CC-style 9-section summary, folded
 *     incrementally (prior summary + this turn). The information-density leg.
 *     On LLM failure the fold carries the prior summary forward (heuristic floor).
 *
 * Invariants (per §6 ladder + §12 P4): never throws, never returns null.
 *
 * See `.claude/design/compaction-v6-rolling.md` §3.1.
 */

import { isToolUIPart } from "ai";

import type { FallbackTier, RollingSummaryPayload, TouchedResource, ZapvolMessagePart } from "@zapvol/common";

import type { CompactionDeps, Turn } from "../../types";
import { sanitizeForLLM } from "../../utils/sanitize";
import { tryLlmFold } from "./fold-llm";

export function emptyPayload(): RollingSummaryPayload {
  return { summary: "", touched: [] };
}

export interface FoldParams {
  deps: CompactionDeps;
  assistantId: string;
  /** The previous rolling generation's payload, or null on the first fold. */
  prevPayload: RollingSummaryPayload | null;
  newTurn: Turn;
}

export interface FoldResult {
  payload: RollingSummaryPayload;
  fallbackTier: FallbackTier;
}

/**
 * Fold `newTurn` into `prevPayload`, producing the next cumulative payload.
 *
 * `touched` always advances deterministically. `summary` is folded incrementally
 * by the LLM (prior summary + this turn); on LLM failure it carries the prior
 * summary forward (heuristic floor). fallbackTier reflects which tier produced it.
 */
export async function foldTurnIntoSummary(params: FoldParams): Promise<FoldResult> {
  const prev = params.prevPayload ?? emptyPayload();
  const safeTurn = sanitizeForLLM(params.newTurn);

  // Deterministic touched-map — drift-free, runs regardless of LLM (§3.1).
  const touched = mergeTouched(prev.touched, extractTouched(safeTurn));

  // Incremental narrative fold (prior summary + this turn), primary → fallback.
  try {
    const llm = await tryLlmFold({ deps: params.deps, prevSummary: prev.summary, newTurn: safeTurn });
    if (llm) {
      return { payload: { summary: llm.summary, touched }, fallbackTier: llm.tier };
    }
  } catch (error) {
    // tryLlmFold should swallow and return null; any throw escaping here is a
    // code bug — log and fall through to the heuristic floor (never block).
    params.deps.logger.warn("compaction.fold_llm_threw", {
      taskId: params.deps.taskId,
      assistantId: params.assistantId,
      error,
    });
  }

  // Heuristic floor — both LLM tiers failed. Carry the prior summary forward
  // unchanged, only advancing the deterministic `touched` map.
  return { payload: { summary: prev.summary, touched }, fallbackTier: "heuristic" };
}

// ============================================================================
// Deterministic touched-map extraction (adapted from the decision-log heuristic)
// ============================================================================

/**
 * Scan the assistant message's tool parts and emit one `TouchedResource` per
 * recognised read/search tool call. Same `kind:identifier` within the turn
 * collapses, unioning toolCallIds. Conservative: unrecognised tools are skipped
 * (false negatives are fine; false positives would pollute the map).
 */
export function extractTouched(turn: Turn): TouchedResource[] {
  const out: TouchedResource[] = [];
  const byKey = new Map<string, TouchedResource>();
  const assistantId = turn.assistant.id;

  for (const part of turn.assistant.parts ?? []) {
    const r = recogniseResourcePart(part);
    if (!r) continue;
    const key = `${r.kind}:${r.identifier}`;
    const prior = byKey.get(key);
    if (prior) {
      if (!prior.toolCallIds.includes(r.toolCallId)) prior.toolCallIds.push(r.toolCallId);
      continue;
    }
    const entry: TouchedResource = { kind: r.kind, identifier: r.identifier, toolCallIds: [r.toolCallId], assistantId };
    byKey.set(key, entry);
    out.push(entry);
  }
  return out;
}

/**
 * Union `next` into `prev` by `kind:identifier`, merging toolCallIds. Cumulative
 * across folds. For a resource touched again, keep the MORE RECENT `assistantId`
 * (next's) so its `view_turn` anchor points at the latest occurrence.
 */
export function mergeTouched(
  prev: readonly TouchedResource[],
  next: readonly TouchedResource[],
): TouchedResource[] {
  const byKey = new Map<string, TouchedResource>();
  for (const t of prev) {
    byKey.set(`${t.kind}:${t.identifier}`, {
      kind: t.kind,
      identifier: t.identifier,
      toolCallIds: [...t.toolCallIds],
      assistantId: t.assistantId,
    });
  }
  for (const t of next) {
    const key = `${t.kind}:${t.identifier}`;
    const prior = byKey.get(key);
    if (prior) {
      for (const id of t.toolCallIds) if (!prior.toolCallIds.includes(id)) prior.toolCallIds.push(id);
      prior.assistantId = t.assistantId; // most recent touch wins
    } else {
      byKey.set(key, {
        kind: t.kind,
        identifier: t.identifier,
        toolCallIds: [...t.toolCallIds],
        assistantId: t.assistantId,
      });
    }
  }
  return [...byKey.values()];
}

interface RecognisedResource {
  kind: TouchedResource["kind"];
  identifier: string;
  toolCallId: string;
}

function recogniseResourcePart(part: ZapvolMessagePart): RecognisedResource | null {
  if (!isToolUIPart(part)) return null;

  const typeStr = (part as { type?: unknown }).type;
  if (typeof typeStr !== "string" || !typeStr.startsWith("tool-")) return null;
  const toolName = typeStr.slice("tool-".length);

  const toolCallId = (part as { toolCallId?: unknown }).toolCallId;
  if (typeof toolCallId !== "string") return null;

  const input = (part as { input?: unknown }).input;
  if (input == null || typeof input !== "object") return null;

  switch (toolName) {
    case "read_file":
    case "view":
    case "ls":
    case "list_dir":
    case "list":
      return tryField(input, "path", "file", toolCallId);
    case "grep":
    case "search_content":
      return tryField(input, "pattern", "grep", toolCallId);
    case "glob":
    case "search_files":
      return tryField(input, "pattern", "search", toolCallId);
    default:
      return null;
  }
}

function tryField(
  input: object,
  field: string,
  kind: TouchedResource["kind"],
  toolCallId: string,
): RecognisedResource | null {
  const v = (input as Record<string, unknown>)[field];
  if (typeof v !== "string" || v.length === 0) return null;
  return { kind, identifier: v, toolCallId };
}
