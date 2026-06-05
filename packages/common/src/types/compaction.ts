// ============================================================================
// Decision Log — compaction: typed append-only decision entries
//
// Stored per-scope; MVP is task-only (`task_decision` / `task_decision_log` /
// `task_compaction`). Chat extension is future work — when introduced, the
// `taskId` field here may be renamed to a more generic `scopeId`. Until then
// the type, DB column, and CompactionDeps parameter all read `taskId`.
//
// See `.claude/design/compaction-decision-log.md`.
// ============================================================================

export type EntryType =
  | "fact"
  | "constraint"
  | "approach_success"
  | "approach_failure"
  | "state_change"
  | "goal_update"
  | "resource_touched";

export interface FactContent {
  statement: string;
  evidence?: { toolCallIds: string[] };
}

export interface ConstraintContent {
  statement: string;
  source: "user" | "system" | "tool_observation";
  evidence?: { toolCallIds: string[] };
}

export interface ApproachSuccessContent {
  did: string;
  outcome: string;
  filesAffected: string[];
  evidence?: { toolCallIds: string[] };
}

export interface ApproachFailureContent {
  tried: string;
  failureReason: string;
  evidence: { toolCallIds: string[] };
  blockedByEntryId?: number;
}

export interface StateChangeContent {
  what: string;
  from?: string;
  to: string;
  evidence?: { toolCallIds: string[] };
}

export interface GoalUpdateContent {
  goal: string;
  status: "active" | "achieved" | "abandoned";
  evidence?: { toolCallIds: string[] };
}

/** Resource the agent has read/searched/visited — first-class to prevent re-exploration. */
export interface ResourceTouchedContent {
  resourceType: "file" | "grep" | "search" | "url" | "tool_result";
  identifier: string;
  lastReadTurn: string;
  toolCallIds: string[];
}

export type EntryContent =
  | FactContent
  | ConstraintContent
  | ApproachSuccessContent
  | ApproachFailureContent
  | StateChangeContent
  | GoalUpdateContent
  | ResourceTouchedContent;

/** Confidence level — `low` is reserved for heuristic-tier extraction (LLM all failed). */
export type EntryConfidence = "high" | "low";

/**
 * One row of the decision data table.
 *
 * Append-only — superseded entries stay in place with `superseded_*` populated,
 * so the audit trail of "what we believed when" is preserved.
 */
export interface CompactionEntry {
  // ─── Scope keys ──────────────────────────────────────────────────────
  id: number;
  taskId: string;
  assistantId: string;

  // ─── Payload ─────────────────────────────────────────────────────────
  entryType: EntryType;
  content: EntryContent;
  confidence: EntryConfidence;
  addedAt: Date;

  // ─── Supersession ────────────────────────────────────────────────────
  /** FK to another entry's id (the one that superseded this row); null = pure abandonment. */
  supersededByEntryId: number | null;
  supersededAt: Date | null;
  supersededReason: string | null;
}

/** Input shape for `compactionRepo.appendEntries` — id/timestamps assigned on insert. */
export interface NewCompactionEntry {
  entryType: EntryType;
  content: EntryContent;
  confidence: EntryConfidence;
  assistantId: string;
}

// ============================================================================
// Extraction job (task_decision_log)
// ============================================================================

export type ExtractionStatus = "pending" | "processing" | "ready" | "failed";
export type FallbackTier = "primary" | "fallback" | "heuristic";

export interface ExtractionRow {
  taskId: string;
  assistantId: string;
  status: ExtractionStatus;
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
// Selective recording — only phase 3 / 5a / 5b / supersession. Routine
// precompact / promote stay in the logger.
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
// Extraction worker result
// ============================================================================

/**
 * Supersession as written to DB — the worker resolves `byEntryId` from the
 * just-inserted new-entry batch, or leaves it null when the supersession has
 * no known replacement (e.g. goal abandoned).
 */
export interface CompactionSupersession {
  entryId: number;
  byEntryId: number | null;
  reason?: string;
}

/**
 * Supersession as produced by extraction (LLM or heuristic) — the extractor
 * names which old entry to mark superseded but cannot know `byEntryId`
 * (the new entries haven't been inserted yet). The worker resolves this.
 */
export interface RawSupersession {
  entryId: number;
  reason?: string;
}

/** Output of one `extractCompactionEntries` call — applied in one transaction. */
export interface ExtractionResult {
  fallbackTier: FallbackTier;
  newEntries: NewCompactionEntry[];
  supersessions: RawSupersession[];
}
