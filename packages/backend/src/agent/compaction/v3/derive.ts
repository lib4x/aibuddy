/**
 * L4 — `derive`: the single compaction operation, RESTORE-first (see v3/DESIGN.md).
 *
 *   Phase 1  RESTORE (pure, L3) — apply the advancing summary + every stored per-part form.
 *   Phase 2  MEASURE the true (post-restore) size. Under trigger → done, restore alone sufficed.
 *   Phase 3  CONTINUE only if still over — oldest-first, apply a NEW lever per candidate part and
 *            store it, until ≤ stop (target) or no candidates remain. Exhausted if still > trigger.
 *
 * Purity + the wall: the orchestration is pure and takes `shrink` as an INJECTED lever, because
 * shrink is deps-coupled (trim via the tool's compactor / llm via `ToolCompactor` — needs the
 * model). `dropToPointer` + `restore` are pure (L3) and called directly. `preferShrink` is the
 * cost knob: preflight (off hot path) prefers shrink to keep gist; step (hot path) leaves it false
 * and drops (free, lossless) instead of paying mid-turn LLM latency.
 *
 * Deferred to the next sub-step (the FLOOR): `advanceSummary` — minting the next summary
 * generation when even dropping every candidate can't reach budget. Its APPLICATION already lives
 * in `restore` (L3); only the deps-coupled minting remains.
 */

import { addressKey, type PartMessage } from "./part-message";
import { dropToPointer, makeSummaryPart, restore, type LeverResult } from "./levers";
import { summaryKey, type PartSnapshot, type SnapshotStore } from "./snapshot-store";

/** Injected deps-coupled levers. Both need the model, so they can't be pure here. */
export interface DeriveDeps {
  /** Reduce one part (trim/llm); null if not shrinkable → derive drops instead. */
  shrink(pm: PartMessage): Promise<LeverResult | null>;
  /**
   * FLOOR — summarize a covered prefix into one dense part. Optional; only invoked at preflight
   * (needs the model). `covered` already includes the prior summary part at its head (restore
   * collapsed it), so summarizing them is naturally incremental — no separate `prev` needed.
   */
  advanceSummary?(covered: PartMessage[]): Promise<{ content: string; reducedTokens: number }>;
}

export interface DeriveBudget {
  /** Redline — must end at or below this, or we're exhausted. */
  trigger: number;
  /** Target — Phase 3 reduces toward this (the hysteresis floor below trigger). */
  stop: number;
}

export interface DeriveOptions {
  budget: DeriveBudget;
  /** Prefer shrink (keep gist, costs LLM) over drop. Preflight true; step false. */
  preferShrink: boolean;
  /**
   * Real-usage calibration offset (message-token space) added to every budget COMPARISON, so the
   * measure/reduce loop targets the real size, not the raw estimate — consistent with the gate.
   * Held CONSTANT through the loop (a conservative approximation: the bias on dropped-away parts is
   * treated as if retained, so we err toward slightly MORE compaction — safe, self-corrects next
   * step). Default 0 (isolated paths / tests). `tokensAfter` stays RAW (it feeds the next real-usage
   * calibration + anti-thrash), only the pass/stop/exhaustion checks are calibrated.
   */
  tokenOffset?: number;
}

export interface DeriveResult {
  parts: PartMessage[];
  tokensAfter: number;
  /** Two legs exhausted and still over `trigger` — caller escalates (ContextLengthError). */
  exhausted: boolean;
}

/**
 * Which parts are individually reducible:
 *   - `tool`    — always (recoverable via `view_tool_call`; toolCallId always present).
 *   - `content` — only WITH a turnId (recoverable via `view_turn`). Without one (step source /
 *     in-flight turn), dropping it would emit a misleading "not recoverable" pointer, so leave it
 *     raw. Text parts aren't the coupled parts (reasoning/tool-call are), so dropping one alone is
 *     provider-safe.
 *   - `position` — never targeted (too small, or coupled: reasoning/step-start/file).
 */
function isCandidate(pm: PartMessage): boolean {
  if (pm.address.by === "tool") return true;
  if (pm.address.by === "content") return pm.turnId !== null;
  return false;
}

const tokensOf = (parts: readonly PartMessage[]): number => parts.reduce((sum, pm) => sum + pm.tokens, 0);

export async function derive(
  raw: PartMessage[],
  store: SnapshotStore,
  deps: DeriveDeps,
  opts: DeriveOptions,
): Promise<DeriveResult> {
  // Phase 1 (restore) + Phases 2-3 (continueToBudget). `compact` (L6) instead restores itself and
  // interposes the sentinel/anti-thrash gate before calling continueToBudget.
  return continueToBudget(restore(raw, store), store, deps, opts);
}

/**
 * Phases 2-3 on ALREADY-RESTORED parts: measure, then continue oldest-first to budget. Split out
 * so `compact` can gate (sentinel + anti-thrash) between restore and continue. Copies its input.
 */
export async function continueToBudget(
  restored: PartMessage[],
  store: SnapshotStore,
  deps: DeriveDeps,
  opts: DeriveOptions,
): Promise<DeriveResult> {
  const { budget, preferShrink } = opts;
  const tokenOffset = opts.tokenOffset ?? 0;
  // Calibrated view = raw estimate + real-usage offset. All budget comparisons use it; `tokens`
  // itself stays RAW (feeds recordSentEstimate + anti-thrash). Offset held constant through the loop.
  const cal = (raw: number): number => raw + tokenOffset;
  let parts = restored.slice(); // we reassign elements + the array (floor); don't mutate the caller's

  // ── Phase 2 — MEASURE the true post-restore size (calibrated) ─────────
  let tokens = tokensOf(parts);
  if (cal(tokens) <= budget.trigger) return { parts, tokensAfter: tokens, exhausted: false };

  // ── Phase 3 — CONTINUE oldest-first until ≤ stop ──────────────────────
  const reduced = new Set<string>(); // addressKeys reduced this pass (guards content dupes)
  // A floor (advanceSummary) is only available at preflight. When it is, an already-shrunk part is
  // left for the summary to fold; when it isn't (step), we must be able to ESCALATE that part to a
  // drop, else a context that's still over budget dead-ends in exhaustion despite reducible space.
  const floorAvailable = preferShrink && deps.advanceSummary !== undefined;
  for (let i = 0; i < parts.length && cal(tokens) > budget.stop; i++) {
    const pm = parts[i];
    if (!isCandidate(pm)) continue;
    const key = addressKey(pm.address);
    if (reduced.has(key)) continue;

    const existing = store.get(key);
    // Terminal: already a drop pointer — nothing left to reduce.
    if (existing?.kind === "part" && existing.method === "drop") continue;
    // Already shrunk (trim/llm) in a prior pass: skip a re-shrink (wasted re-LLM). If a floor is
    // available it will fold this part; if not, fall through to escalate it to a drop.
    const alreadyShrunk = existing !== undefined;
    if (alreadyShrunk && floorAvailable) continue;

    // Fresh → shrink (if preferred) then drop-fallback; already-shrunk w/o floor → drop (escalate).
    let result: LeverResult | null = !alreadyShrunk && preferShrink ? await deps.shrink(pm) : null;
    if (!result) {
      // Coupled parts (signed-reasoning turn) must not be dropped — that would orphan the thinking
      // signature. Shrink (above) is safe; a drop is not, so leave it raw and move on.
      if (pm.coupled) continue;
      result = dropToPointer(pm); // free, lossless, total fallback
    }

    await store.put(key, result.snapshot);
    const reducedTokens = result.snapshot.kind === "part" ? (result.snapshot as PartSnapshot).reducedTokens : pm.tokens;
    parts[i] = { ...pm, part: result.part, tokens: reducedTokens };
    reduced.add(key);
    tokens += reducedTokens - pm.tokens; // O(1) delta — only parts[i] changed (was an O(n) re-sum)
  }

  // ── FLOOR — per-part reduction wasn't enough: summarize the oldest prefix into the advancing summary.
  // Preflight-only (LLM); at step (no advanceSummary / preferShrink false) we return exhausted and
  // let error-recovery re-run preflight. One summarize per call — if still over, the next preflight
  // summarizes a larger prefix (no loop here).
  if (cal(tokens) > budget.trigger && preferShrink && deps.advanceSummary) {
    const anchorIdx = pickSummaryAnchor(parts, budget.stop);
    if (anchorIdx >= 0) {
      const prev = store.latestSummary() ?? null;
      const { content, reducedTokens } = await deps.advanceSummary(parts.slice(0, anchorIdx + 1));
      const coverage = addressKey(parts[anchorIdx].address);
      await store.put(summaryKey(coverage), {
        kind: "summary",
        content,
        coverage,
        prevKey: prev ? summaryKey(prev.coverage) : null,
        seq: (prev?.seq ?? -1) + 1,
        reducedTokens,
      });
      parts = [makeSummaryPart(content, reducedTokens), ...parts.slice(anchorIdx + 1)];
      tokens = tokensOf(parts);
    }
  }

  // Under trigger (danger line) is acceptable even if we didn't reach stop (hysteresis deadzone).
  return { parts, tokensAfter: tokens, exhausted: cal(tokens) > budget.trigger };
}

/**
 * Pick the SUMMARY ANCHOR — the boundary up to which the oldest prefix is summarized, keeping a
 * recent raw window of ~`keepTokens`. Walk newest→oldest, accumulating; the first index where the
 * kept tail would exceed `keepTokens` is the token boundary. Then SNAP it back to the nearest
 * UNIQUELY + stably addressed part: the summary's `coverage` key must resolve to exactly this
 * position on a later restore (`applySummary` does `findIndex(addressKey === coverage)`, taking the
 * FIRST match). `tool` keys are globally unique (toolCallId). `content` keys are source-independent
 * but NON-injective — two distinct parts with identical ≥300-token text share one `c:<hash>` key —
 * so a content anchor is accepted ONLY when its key occurs once in `parts`; otherwise findIndex
 * could match an earlier twin and collapse the WRONG prefix (duplicating/dropping raw context).
 * `position` keys aren't matchable across reconstructions. Walk further back rather than mint an
 * ambiguous boundary. Returns -1 when everything fits in `keepTokens`, or when no uniquely-addressed
 * stable part lies in the summarized region (safe: no summary this pass → caller escalates).
 */
function pickSummaryAnchor(parts: readonly PartMessage[], keepTokens: number): number {
  let acc = 0;
  let tokBoundary = -1;
  for (let i = parts.length - 1; i >= 0; i--) {
    acc += parts[i].tokens;
    if (acc > keepTokens) {
      tokBoundary = i;
      break;
    }
  }
  if (tokBoundary < 0) return -1;
  // First index each addressKey appears at. `applySummary` resolves `coverage` via findIndex (FIRST
  // match), so a content anchor is safe iff it IS its key's first occurrence — an earlier twin would
  // steal the match (wrong prefix collapsed); a later twin in the kept tail is harmless (findIndex
  // never reaches it), so this is precise, not merely "globally unique".
  const firstIndexOfKey = new Map<string, number>();
  for (let i = 0; i < parts.length; i++) {
    const k = addressKey(parts[i].address);
    if (!firstIndexOfKey.has(k)) firstIndexOfKey.set(k, i);
  }
  for (let i = tokBoundary; i >= 0; i--) {
    const address = parts[i].address;
    if (address.by === "tool") return i; // globally unique by toolCallId
    if (address.by === "content" && firstIndexOfKey.get(addressKey(address)) === i) return i; // first occurrence
  }
  return -1;
}
