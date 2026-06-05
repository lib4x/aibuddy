/**
 * LLM extraction — Tier 1 (primary model) + Tier 2 (fallback model) wrapper
 * around `tryStructuredWithFallback`.
 *
 * On success: returns parsed + validated `ExtractionResult` with `fallbackTier`
 * set to which model produced it. On total failure: returns `null` and the
 * caller falls back to Tier 3 heuristic.
 *
 * The Zod schema (declared inline below, NOT in @zapvol/common because we want
 * per-call narrow validation: invalid entries are dropped, not all-or-nothing
 * rejected) provides the AI SDK structured-output contract.
 */

import { z } from "zod";

import type { CompactionEntry, ExtractionResult, NewCompactionEntry } from "@zapvol/common";
import { contentSchemaByEntryType, entryTypeSchema } from "@zapvol/common";

import type { CompactionDeps, Turn } from "../types";
import { tryStructuredWithFallback } from "../utils/llm";
import { buildExtractionUserPrompt, EXTRACTION_SYSTEM_PROMPT } from "./extract-prompt";

// ============================================================================
// LLM output schema
// ============================================================================

// Loose schema for the LLM's raw output — we accept any entryType + any
// content shape here, then validate per-entry-type narrowly below. This lets
// us drop a single bad entry without nuking the whole extraction.
//
// `confidence` is overridden by the caller (validateAndNarrowNewEntries forces
// "high" regardless). LLM occasionally produces "medium" / "low" / unexpected
// strings here — a `z.literal("high")` would reject the WHOLE entry on that
// mismatch, costing us the rest of the (otherwise valid) extraction. Accept
// any string and discard.
const llmNewEntrySchema = z.object({
  entryType: entryTypeSchema,
  content: z.unknown(),
  confidence: z.string().optional(),
  assistantId: z.string().min(1).optional(),
});

const llmSupersessionSchema = z.object({
  entryId: z.number().int().positive(),
  reason: z.string().max(500).optional(),
});

const llmOutputSchema = z.object({
  newEntries: z.array(llmNewEntrySchema).default([]),
  supersessions: z.array(llmSupersessionSchema).default([]),
});

// ============================================================================
// Public entry
// ============================================================================

export interface TryLlmExtractParams {
  deps: CompactionDeps;
  assistantId: string;
  prevActiveEntries: readonly CompactionEntry[];
  newTurn: Turn;
}

/**
 * Run primary → fallback model chain. Returns the validated extraction or
 * `null` if both tiers fail (network / schema / exception).
 *
 * `fallbackTier` reflects which model succeeded (`"primary"` or `"fallback"`).
 */
export async function tryLlmExtract(params: TryLlmExtractParams): Promise<ExtractionResult | null> {
  const { deps, assistantId, prevActiveEntries, newTurn } = params;

  const userPrompt = buildExtractionUserPrompt({
    assistantId,
    prevActiveEntries,
    newTurn,
  });

  const result = await tryStructuredWithFallback(deps, {
    system: EXTRACTION_SYSTEM_PROMPT,
    prompt: userPrompt,
    schema: llmOutputSchema,
    logModule: "compaction.extract",
    failureEvent: "compaction.extract_llm_failed",
    successEvent: "compaction.extract_llm_ok",
    // Empty output is valid — short clarification turns produce nothing.
    validate: () => true,
  });

  if (!result) return null;

  const newEntries = validateAndNarrowNewEntries(result.output.newEntries, assistantId);
  const supersessions = validateSupersessions(result.output.supersessions, prevActiveEntries);

  return {
    fallbackTier: result.tier,
    newEntries,
    supersessions,
  };
}

// ============================================================================
// Validation — narrow each entry's content schema by its entryType.
//
// LLM can be sloppy: an `approach_failure` entry might be missing `evidence`,
// a `resource_touched` might omit `lastReadTurn`. We drop bad entries
// individually rather than rejecting the whole batch — partial extraction is
// strictly better than no extraction.
// ============================================================================

function validateAndNarrowNewEntries(
  raw: z.infer<typeof llmNewEntrySchema>[],
  assistantId: string,
): NewCompactionEntry[] {
  const out: NewCompactionEntry[] = [];
  for (const e of raw) {
    const contentSchema = contentSchemaByEntryType[e.entryType];
    const parsed = contentSchema.safeParse(e.content);
    if (!parsed.success) {
      // Single bad entry — skip rather than poison the batch. LLM can do
      // better next turn; meanwhile the rest are valid.
      continue;
    }
    out.push({
      entryType: e.entryType,
      content: parsed.data,
      confidence: "high",
      assistantId, // Authoritative — ignore any LLM-supplied value to prevent cross-turn pollution.
    });
  }
  return out;
}

/**
 * Validate supersessions: each entryId must point to a currently-active prior
 * entry. Drops references to entries that don't exist (LLM hallucination) or
 * are already superseded (no-op).
 *
 * Returns `RawSupersession[]` — no `byEntryId`. The worker resolves that at
 * commit time using the just-inserted new-entry batch.
 */
function validateSupersessions(
  raw: z.infer<typeof llmSupersessionSchema>[],
  prevActiveEntries: readonly CompactionEntry[],
): ExtractionResult["supersessions"] {
  const activeIds = new Set(prevActiveEntries.map((e) => e.id));
  const out: ExtractionResult["supersessions"] = [];
  for (const s of raw) {
    if (!activeIds.has(s.entryId)) continue;
    out.push({
      entryId: s.entryId,
      reason: s.reason,
    });
  }
  return out;
}
