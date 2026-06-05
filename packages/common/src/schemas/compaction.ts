// ============================================================================
// Decision Log — content schemas
//
// Zod-validate the `content` JSONB column on the way out of the database and
// the way in from LLM extraction output. Drives runtime safety for the
// untyped jsonb boundary; the .infer'd TS types intentionally mirror the
// hand-written interfaces in @zapvol/common/types/decision.ts.
// ============================================================================

import { z } from "zod";

export const entryTypeSchema = z.enum([
  "fact",
  "constraint",
  "approach_success",
  "approach_failure",
  "state_change",
  "goal_update",
  "resource_touched",
]);

export const entryConfidenceSchema = z.enum(["high", "low"]);

export const extractionStatusSchema = z.enum(["pending", "processing", "ready", "failed"]);

export const fallbackTierSchema = z.enum(["primary", "fallback", "heuristic"]);

export const compactionPhaseSchema = z.enum([
  "phase3_lazy_compact",
  "phase5a_drop",
  "phase5b_breach",
  "supersession",
]);

// ---------------------------------------------------------------------------
// Per-type content schemas
// ---------------------------------------------------------------------------

const evidenceSchema = z.object({
  toolCallIds: z.array(z.string()),
});

export const factContentSchema = z.object({
  statement: z.string().min(1).max(2000),
  evidence: evidenceSchema.optional(),
});

export const constraintContentSchema = z.object({
  statement: z.string().min(1).max(2000),
  source: z.enum(["user", "system", "tool_observation"]),
  evidence: evidenceSchema.optional(),
});

export const approachSuccessContentSchema = z.object({
  did: z.string().min(1).max(2000),
  outcome: z.string().min(1).max(2000),
  filesAffected: z.array(z.string()).max(50),
  evidence: evidenceSchema.optional(),
});

export const approachFailureContentSchema = z.object({
  tried: z.string().min(1).max(2000),
  failureReason: z.string().min(1).max(2000),
  evidence: evidenceSchema,
  blockedByEntryId: z.number().int().nonnegative().optional(),
});

export const stateChangeContentSchema = z.object({
  what: z.string().min(1).max(2000),
  from: z.string().max(2000).optional(),
  to: z.string().min(1).max(2000),
  evidence: evidenceSchema.optional(),
});

export const goalUpdateContentSchema = z.object({
  goal: z.string().min(1).max(2000),
  status: z.enum(["active", "achieved", "abandoned"]),
  evidence: evidenceSchema.optional(),
});

export const resourceTouchedContentSchema = z.object({
  resourceType: z.enum(["file", "grep", "search", "url", "tool_result"]),
  identifier: z.string().min(1).max(2000),
  lastReadTurn: z.string().min(1),
  toolCallIds: z.array(z.string()).min(1),
});

/**
 * Discriminated union of all entry contents. Use with `entryType` as the
 * discriminator when validating a `(entryType, content)` pair.
 */
export const entryContentSchema = z.union([
  factContentSchema,
  constraintContentSchema,
  approachSuccessContentSchema,
  approachFailureContentSchema,
  stateChangeContentSchema,
  goalUpdateContentSchema,
  resourceTouchedContentSchema,
]);

// Per-entry-type narrow schema — used by the extraction worker to validate
// (entryType, content) coherently. Lookup keyed by entry_type string.
export const contentSchemaByEntryType = {
  fact: factContentSchema,
  constraint: constraintContentSchema,
  approach_success: approachSuccessContentSchema,
  approach_failure: approachFailureContentSchema,
  state_change: stateChangeContentSchema,
  goal_update: goalUpdateContentSchema,
  resource_touched: resourceTouchedContentSchema,
} as const;

// ---------------------------------------------------------------------------
// New-entry input + supersession + extraction result
// ---------------------------------------------------------------------------

export const newCompactionEntrySchema = z
  .object({
    entryType: entryTypeSchema,
    content: entryContentSchema,
    confidence: entryConfidenceSchema,
    assistantId: z.string().min(1),
  })
  .refine(
    (e) => contentSchemaByEntryType[e.entryType].safeParse(e.content).success,
    { message: "content shape does not match entryType", path: ["content"] },
  );

/** DB shape — byEntryId nullable because some supersessions have no known replacer. */
export const compactionSupersessionSchema = z.object({
  entryId: z.number().int().positive(),
  byEntryId: z.number().int().positive().nullable(),
  reason: z.string().max(500).optional(),
});

/** Raw (extractor-side) — no byEntryId concept. Worker resolves at commit time. */
export const rawSupersessionSchema = z.object({
  entryId: z.number().int().positive(),
  reason: z.string().max(500).optional(),
});

export const extractionResultSchema = z.object({
  fallbackTier: fallbackTierSchema,
  newEntries: z.array(newCompactionEntrySchema),
  supersessions: z.array(rawSupersessionSchema),
});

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
