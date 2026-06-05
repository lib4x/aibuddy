/**
 * Tier 3 heuristic extraction — fires when both LLM tiers fail.
 *
 * **Restricted scope** (per `.claude/design/compaction-decision-log.md` §5.3):
 * only emits `resource_touched` entries with `confidence='low'`. Other entry
 * types (fact / constraint / approach_failure / etc.) need semantic
 * understanding — the heuristic refuses rather than hallucinating.
 *
 * **Invariants** (per §11.2):
 * - Never returns `null`, never throws.
 * - Output is always valid `ExtractionResult` shape, possibly empty.
 * - All emitted entries carry `confidence='low'` so downstream consumers
 * and the agent prompt can flag them as advisory.
 */

import { isToolUIPart } from "ai";

import type {
  ExtractionResult,
  NewCompactionEntry,
  ResourceTouchedContent,
  ZapvolMessagePart,
  ZapvolUIMessage,
} from "@zapvol/common";

import type { Turn } from "../types";

/**
 * Heuristic: scan the assistant message's tool parts and emit one
 * `resource_touched` entry per recognised read/search tool call. Same
 * resourceKey within one turn collapses into one entry.
 */
export function extractHeuristic(turn: Turn): ExtractionResult {
  const adds: NewCompactionEntry[] = [];
  const seenKeys = new Set<string>();

  for (const part of iterateAssistantParts(turn.assistant)) {
    const recognised = recogniseResourcePart(part);
    if (!recognised) continue;

    const dedupeKey = `${recognised.resourceType}:${recognised.identifier}`;
    if (seenKeys.has(dedupeKey)) {
      // Merge toolCallIds into the prior entry of the same key.
      const prior = adds.find(
        (e): e is NewCompactionEntry & { content: ResourceTouchedContent } =>
          e.entryType === "resource_touched" &&
          (e.content as ResourceTouchedContent).resourceType === recognised.resourceType &&
          (e.content as ResourceTouchedContent).identifier === recognised.identifier,
      );
      if (prior) {
        prior.content.toolCallIds.push(recognised.toolCallId);
      }
      continue;
    }
    seenKeys.add(dedupeKey);

    const content: ResourceTouchedContent = {
      resourceType: recognised.resourceType,
      identifier: recognised.identifier,
      lastReadTurn: turn.assistant.id,
      toolCallIds: [recognised.toolCallId],
    };
    adds.push({
      entryType: "resource_touched",
      content,
      confidence: "low",
      assistantId: turn.assistant.id,
    });
  }

  return {
    fallbackTier: "heuristic",
    newEntries: adds,
    supersessions: [],
  };
}

// ---------------------------------------------------------------------------
// Tool-part recognition
//
// Conservative recognition — if we can't confidently classify a part, skip it.
// False negatives are fine (LLM tier next turn will catch up); false positives
// would put bogus resource_touched entries into the decision log.
// ---------------------------------------------------------------------------

interface RecognisedResource {
  resourceType: ResourceTouchedContent["resourceType"];
  identifier: string;
  toolCallId: string;
}

function iterateAssistantParts(assistant: Turn["assistant"]): readonly ZapvolMessagePart[] {
  return assistant.parts ?? [];
}

function recogniseResourcePart(part: ZapvolMessagePart): RecognisedResource | null {
  if (!isToolUIPart(part)) return null;

  // Tool name lives on `part.type` as "tool-<name>" (AI SDK v6 convention).
  // Defensive: don't trust shape, check before access.
  const typeStr = (part as { type?: unknown }).type;
  if (typeof typeStr !== "string" || !typeStr.startsWith("tool-")) return null;
  const toolName = typeStr.slice("tool-".length);

  const toolCallId = (part as { toolCallId?: unknown }).toolCallId;
  if (typeof toolCallId !== "string") return null;

  const input = (part as { input?: unknown }).input;
  if (input == null || typeof input !== "object") return null;

  // Tool-name → (resourceType, identifier-extractor) routing table.
  // Conservative: only the canonical fs/search tool names; anything else
  // returns null and is skipped by the heuristic.
  switch (toolName) {
    case "read_file":
    case "view":
      return tryExtractField(input, "path", "file", toolCallId);
    case "ls":
    case "list_dir":
    case "list":
      return tryExtractField(input, "path", "file", toolCallId);
    case "grep":
    case "search_content":
      return tryExtractField(input, "pattern", "grep", toolCallId);
    case "glob":
    case "search_files":
      return tryExtractField(input, "pattern", "search", toolCallId);
    default:
      return null;
  }
}

function tryExtractField(
  input: object,
  fieldName: string,
  resourceType: ResourceTouchedContent["resourceType"],
  toolCallId: string,
): RecognisedResource | null {
  const v = (input as Record<string, unknown>)[fieldName];
  if (typeof v !== "string" || v.length === 0) return null;
  return { resourceType, identifier: v, toolCallId };
}

// Re-export the ZapvolUIMessage import so consumers of this module can avoid
// circular type imports in tests. (No behavioral implication.)
export type { ZapvolUIMessage };
