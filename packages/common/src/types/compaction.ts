// ============================================================================
// Compaction types — V6 rolling.
//
// `task_compaction` stores rolling-summary generations (see RollingSummary
// below); `task_compaction_log` tracks the async fold job; `task_tool_compaction`
// is the step-level tool-compaction audit. Scope is task-only for now (`taskId`);
// a future chat extension may generalize to `scopeId`.
//
// See `.claude/design/compaction-v6-rolling.md`.
// ============================================================================

// ============================================================================
// Compaction job (task_compaction_log)
// ============================================================================

export type CompactionJobStatus = "pending" | "processing" | "ready" | "failed";
export type FallbackTier = "primary" | "fallback" | "heuristic";

export interface CompactionJobRow {
  taskId: string;
  assistantId: string;
  status: CompactionJobStatus;
  fallbackTier: FallbackTier | null;
  enqueuedAt: Date;
  processingAt: Date | null;
  completedAt: Date | null;
  attemptCount: number;
  error: string | null;
  addedEntryCount: number | null;
  supersededEntryCount: number | null;
}

// ============================================================================
// Compaction audit (task_compaction)
//
// Selective recording — step-level tool phases 3 / 5a / 5b + tool-output
// supersession. Routine precompact / promote stay in the logger.
// ============================================================================

export type CompactionPhase = "phase3_lazy_compact" | "phase5a_drop" | "phase5b_breach" | "supersession";

export interface CompactionEvent {
  // ─── Scope keys ──────────────────────────────────────────────────────
  id: number;
  taskId: string;
  assistantId: string | null;
  toolCallId: string;

  // ─── Payload ─────────────────────────────────────────────────────────
  toolName: string;
  phase: CompactionPhase;
  fallbackTier: FallbackTier | null;
  rawTokenCount: number | null;
  compactedTokenCount: number | null;
  offloadRef: string | null;
  occurredAt: Date;
}

export interface NewCompactionEvent {
  assistantId: string | null;
  toolCallId: string;
  toolName: string;
  phase: CompactionPhase;
  fallbackTier?: FallbackTier | null;
  rawTokenCount?: number | null;
  compactedTokenCount?: number | null;
  offloadRef?: string | null;
}

// ============================================================================
// Rolling Summary (V6) — replaces the decision-log entry shape above
//
// One row per fold = one cumulative rolling-summary generation, anchored at the
// last folded assistant message. Latest row (highest id) = current summary.
//
// Payload has two legs (§3.1):
//   - `summary`: a narrative digest (the CC-style 9-section summary), produced
//     incrementally by the LLM (prev summary + new turn). The information-density
//     leg.
//   - `touched`: a deterministically-extracted resource map (drift-free), each
//     entry carrying a `view_turn(assistantId)` recovery anchor. The
//     anti-re-exploration / recoverable-tool leg.
//
// NOTE: the decision-log types above (EntryType/EntryContent/CompactionEntry/…)
// are retiring in V6 M7. They stay until the v1 engine consumers are rewired.
// See `.claude/design/compaction-v6-rolling.md` §3.1.
// ============================================================================

/** A resource the agent already read/searched — the deterministic anti-re-exploration map. */
export interface TouchedResource {
  kind: "file" | "grep" | "search" | "url" | "tool_result";
  identifier: string;
  toolCallIds: string[];
  /** Assistant id of the (most recent) turn that touched it — the `view_turn(assistantId)` recovery anchor. */
  assistantId: string;
}

/**
 * The fold content contract (§3.1). `summary` is the LLM-authored narrative
 * digest (cumulative — each fold folds the new turn into the prior summary).
 * `touched` is the deterministically-extracted, drift-free recovery map.
 */
export interface RollingSummaryPayload {
  summary: string;
  touched: TouchedResource[];
}

/**
 * One rolling-summary generation (the reshaped `task_compaction` row).
 * Append-only — each fold inserts a new row; the latest (highest `id`) is current.
 */
export interface RollingSummary {
  id: number;
  taskId: string;
  /**
   * The assistant turn this rolling generation covers through (inclusive).
   * NOTE: due to the read-side one-turn delay it's written one turn late, so it
   * does NOT line up with `task_compaction_log.assistant_id` (the job key) for
   * the same fold event — don't blind-join the two tables on assistant_id.
   */
  assistantId: string;
  payload: RollingSummaryPayload;
  fallbackTier: FallbackTier | null;
  createdAt: Date;
}

/** Input to `appendFold` — `id`/`createdAt` assigned on insert. */
export interface NewRollingSummary {
  assistantId: string;
  payload: RollingSummaryPayload;
  fallbackTier: FallbackTier;
}
