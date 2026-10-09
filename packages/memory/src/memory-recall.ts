/**
 * Memory recall — LLM selection over the memory manifest.
 *
 * Mirrors the extraction path (memory-extraction.ts): scan headers → format manifest → a cheap
 * structured LLM call picks the filenames clearly relevant to the query → read those files. This
 * replaces brittle keyword-substring matching: the selector judges by MEANING, not lexical overlap,
 * so a query phrased differently from a memory's description still hits. Ported from claude-code's
 * `findRelevantMemories`, domain-neutralized (operator agent, not a coding agent).
 */

import type { LanguageModel } from "ai";
import { z } from "zod";

import type { MemoryFile } from "@aibuddy/common";
import { aiGenerateStructured } from "@aibuddy/ai";
import { noopLogger, type Logger } from "@aibuddy/logger";

import type { MemoryService } from "./memory-service";

/**
 * Model for recall selection — a fast, cheap classifier is exactly right for "pick the relevant
 * filenames from a manifest". Fixed here (not the conversation/compaction model) so the choice is
 * centralized and swappable in one place.
 */
export const MEMORY_RECALL_MODEL_ID = "google/gemini-3.1-flash-lite";

const selectionSchema = z.object({
  filenames: z
    .array(z.string())
    .describe("Filenames of the memories clearly useful for this request (up to 5). Empty array if none apply."),
});

const SELECT_INSTRUCTIONS = `You are selecting saved memories that will help with the user's current request. You are given the request and a list of available memory files, each with its type, filename, and one-line description.

Return the filenames of the memories that are CLEARLY useful for this request (up to 5). Judge by meaning, not just keyword overlap.
- If you are unsure a memory is relevant, leave it out — be selective and discerning.
- If none are clearly useful, return an empty list.`;

export interface FindRelevantMemoriesParams {
  query: string;
  memoryService: MemoryService;
  model: LanguageModel;
  limit?: number;
  log?: Logger;
}

/**
 * Select the memories relevant to `query` via a structured LLM call over the manifest, then read
 * their full content. Returns [] on empty store or a failed/empty selection.
 */
export async function findRelevantMemories(params: FindRelevantMemoriesParams): Promise<MemoryFile[]> {
  const { query, memoryService, model, limit = 5, log = noopLogger } = params;

  const headers = await memoryService.scanMemories();
  if (headers.length === 0) return [];

  const manifest = memoryService.formatManifest(headers);
  const valid = new Set(headers.map((h) => h.filename));

  let picked: string[];
  try {
    const { output } = await aiGenerateStructured({
      usageSource: "memory",
      model,
      instructions: SELECT_INSTRUCTIONS,
      prompt: `User request: ${query}\n\nAvailable memories:\n${manifest}`,
      schema: selectionSchema,
    });
    picked = (output?.filenames ?? []).filter((f) => valid.has(f)).slice(0, limit);
  } catch (err) {
    log.warn("memory.recall.select_failed", { err });
    return [];
  }

  const files = await Promise.all(picked.map((f) => memoryService.readMemory(f)));
  const found = files.filter((m): m is MemoryFile => m !== null);

  // Recall = use: bump each surfaced memory's hit count + recency (fire-and-forget) so used
  // memories resist eviction and the management UI can show what's actually earning its keep.
  if (found.length > 0) {
    void memoryService.recordRecall(found.map((m) => m.filename)).catch((err) => {
      log.warn("memory.recall.record_failed", { err });
    });
  }

  return found;
}
