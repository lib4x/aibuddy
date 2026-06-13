// ============================================================================
// Compaction schemas — V6 rolling.
//
// Zod-validate the jsonb/text boundaries: the fold job status, the tool-audit
// event, the rolling payload. Mirrors the hand-written interfaces in
// @zapvol/common/types/compaction.ts.
// ============================================================================

import { z } from "zod";

/** Fold job lifecycle status (task_compaction_log.status). */
export const extractionStatusSchema = z.enum(["pending", "processing", "ready", "failed"]);

export const fallbackTierSchema = z.enum(["primary", "fallback", "heuristic"]);

/** Step-level tool-compaction phases (task_tool_compaction.phase). */
export const compactionPhaseSchema = z.enum([
  "phase3_lazy_compact",
  "phase5a_drop",
  "phase5b_breach",
  "supersession",
]);

// ---------------------------------------------------------------------------
// Compaction audit
// ---------------------------------------------------------------------------

export const newCompactionEventSchema = z.object({
  assistantId: z.string().min(1).nullable(),
  toolCallId: z.string().min(1),
  toolName: z.string().min(1),
  phase: compactionPhaseSchema,
  fallbackTier: fallbackTierSchema.nullable().optional(),
  rawTokenCount: z.number().int().nonnegative().nullable().optional(),
  compactedTokenCount: z.number().int().nonnegative().nullable().optional(),
  offloadRef: z.string().nullable().optional(),
});

// ---------------------------------------------------------------------------
// Rolling Summary (V6) — fold content contract (§3.1)
//
// Validates the rolling payload on the way out of the jsonb column and the way
// in from the fold (LLM + deterministic touched-map). Mirrors the hand-written
// interfaces in @zapvol/common/types/compaction.ts.
// ---------------------------------------------------------------------------

export const touchedResourceSchema = z.object({
  kind: z.enum(["file", "grep", "search", "url", "tool_result"]),
  identifier: z.string().min(1).max(2000),
  toolCallIds: z.array(z.string()),
  assistantId: z.string().min(1),
});

export const rollingSummaryPayloadSchema = z.object({
  summary: z.string(),
  touched: z.array(touchedResourceSchema).max(500),
});

export const newRollingSummarySchema = z.object({
  assistantId: z.string().min(1),
  payload: rollingSummaryPayloadSchema,
  fallbackTier: fallbackTierSchema,
});
