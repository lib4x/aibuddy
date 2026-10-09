/**
 * Memory Extraction — automatic background extraction of memories from conversation.
 *
 * Runs fire-and-forget in onFinish callbacks (same pattern as turn-precompact).
 * Uses a lightweight model (compaction-grade, e.g. Haiku) to analyze recent messages
 * and extract durable memories.
 *
 * Mutual exclusion: if the agent made any explicit memory write (memory_save /
 * memory_update / memory_delete) during the turn, extraction is skipped.
 */

import type { LanguageModel } from "ai";
import { z } from "zod";

import type { AppMessage, MemoryFile, MemoryHeader } from "@aibuddy/common";
import { memoryTypeSchema } from "@aibuddy/common";
import { aiGenerateStructured } from "@aibuddy/ai";
import { noopLogger, type Logger } from "@aibuddy/logger";

import type { MemoryService } from "./memory-service";

// ============================================================================
// Tuning
// ============================================================================

/** How many recent user+assistant pairs the extractor reads. Wider than one turn so a
 *  preference stated across an exchange is judged in aggregate, not turn-by-turn. */
const EXTRACT_WINDOW_PAIRS = 3;

/**
 * Conservative "is this window even worth analyzing?" gate (see {@link shouldExtractMemories}).
 *
 * Durable, user-specific memory almost always carries an explicit preference / identity /
 * correction / long-term-project marker. A pure factual turn ("what's the weather", "explain
 * recursion", "read this file") carries none — so absent EVERY marker below, we skip the LLM
 * call entirely. Bare first-person ("help me…", "帮我…") is intentionally NOT a marker: it
 * appears in almost every request and would defeat the gate. This is a cheap pre-filter, not
 * the final arbiter — the extraction model still returns empty for anything non-durable that
 * slips through. Missing a marker-less preference is acceptable: explicit `memory_save` covers
 * "remember this", and durable facts tend to recur. en + zh (the product's two languages).
 */
const DURABLE_CUE_RE =
  /\b(prefer|preference|favou?rite|always|never|usually|instead|remember (that|this|me)|from now on|going forward|my name|call me|i am a|i'?m a|i work|i use|i'?m using|my team|my company|my role|my project|our team|we (use|prefer)|deadline|do not|don'?t)\b|偏好|更喜欢|喜欢|讨厌|习惯(用|上)|总是|从不|记住|别再|不要再|我叫|叫我|我是[^吗?？]|我的名字|我们团队|我们公司|我的项目|我负责|以后(都|请)|从现在起|默认(用|使用)|我一般|我通常/i;

/**
 * Write-side dedup threshold. Two memories of the same type whose descriptions share ≥ this
 * fraction of character bigrams are treated as the same memory (the newer overwrites in place),
 * catching near-duplicates the model filed under a *different* filename. Deliberately high to
 * avoid merging genuinely distinct facts.
 */
const SIMILARITY_THRESHOLD = 0.6;

// ============================================================================
// Write-side reconciliation (dedup + salience) — keeps auto-extraction from
// piling up near-duplicate or low-value memories.
// ============================================================================

function normalizeText(s: string): string {
  return s.toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, "");
}

/** Character-bigram set — a language-agnostic similarity basis (works for en words + CJK runs). */
function bigrams(s: string): Set<string> {
  const n = normalizeText(s);
  const set = new Set<string>();
  if (n.length < 2) {
    if (n) set.add(n);
    return set;
  }
  for (let i = 0; i < n.length - 1; i++) set.add(n.slice(i, i + 2));
  return set;
}

function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 && b.size === 0) return 1;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter++;
  return inter / (a.size + b.size - inter);
}

function ensureMd(filename: string): string {
  return filename.endsWith(".md") ? filename : filename + ".md";
}

/**
 * Resolve the filename a candidate should write to: its own (ADD), an exact existing match
 * (UPDATE), or — when the model filed a near-duplicate under a fresh name — the similar
 * existing memory's filename (UPDATE in place instead of a second copy).
 */
function reconcileTarget(cand: ExtractedMemory, headers: MemoryHeader[]): string {
  const md = ensureMd(cand.filename);
  if (headers.some((h) => h.filename === md)) return md;

  const candBigrams = bigrams(cand.description);
  let best: { filename: string; score: number } | null = null;
  for (const h of headers) {
    if (h.type !== cand.type) continue;
    const score = jaccard(candBigrams, bigrams(h.description));
    if (score >= SIMILARITY_THRESHOLD && (!best || score > best.score)) best = { filename: h.filename, score };
  }
  return best ? best.filename : md;
}

/** True when the candidate says nothing new versus what's already stored (→ NOOP, skip the write). */
function isEquivalent(existing: MemoryFile, cand: ExtractedMemory): boolean {
  return (
    normalizeText(existing.description) === normalizeText(cand.description) &&
    normalizeText(existing.content) === normalizeText(cand.content)
  );
}

// ============================================================================
// Types
// ============================================================================

export interface MemoryExtractionParams {
  /** Full message history from onFinish */
  messages: AppMessage[];
  /** Memory logic layer (owns its storage backend internally) */
  memoryService: MemoryService;
  /** Lightweight model selected by the composition root. */
  model: LanguageModel;
  log?: Logger;
}

// ============================================================================
// Extraction schema
// ============================================================================

const extractionResultSchema = z.object({
  memories: z
    .array(
      z.object({
        filename: z
          .string()
          .describe(
            "Reuse an EXISTING filename verbatim when this refines or duplicates a listed memory; only invent a new one (e.g. 'user_role.md') for genuinely new information.",
          ),
        name: z.string().describe("Human-readable memory name"),
        description: z.string().describe("One-line summary for recall matching"),
        type: memoryTypeSchema,
        salience: z
          .enum(["high", "medium", "low"])
          .describe("How durably useful across future sessions. 'low' = borderline; it will be dropped."),
        content: z.string().describe("Full memory content in markdown"),
      }),
    )
    .describe("Extracted memories. Empty array if nothing worth saving."),
});

type ExtractedMemory = z.infer<typeof extractionResultSchema>["memories"][number];

// ============================================================================
// Prompt
// ============================================================================

function buildExtractionPrompt(recentText: string, existingManifest: string): string {
  return `You are a memory extraction agent. Analyze the following conversation excerpt and extract any durable memories worth persisting across future sessions.

## Memory Types
- **user** — User's role, preferences, expertise, knowledge background
- **feedback** — User corrections or confirmations on your approach (what to do / not do)
- **project** — Project context not derivable from code or files (deadlines, decisions, motivations)
- **reference** — Pointers to external systems, URLs, or documentation

## The Test — a memory must pass ALL THREE
1. **About the user**, not about the world ("I prefer X" ✓ / "the weather in Beijing is sunny" ✗)
2. **Stable** — still true next week ("my role is…", "we always…" ✓ / a current task's working state, today's weather ✗)
3. **Not recoverable** elsewhere — can't just be re-read from a file or connected system ✗

## What NOT to Extract
- Code patterns, architecture, or file paths (derivable from code)
- Debugging solutions (the fix is in the code)
- Ephemeral task details, lookups, or current conversation context
- Generic knowledge the model already knows
- Anything already captured in existing memories below

## Rules
- Only extract information explicitly stated or strongly implied in the conversation
- Do NOT investigate or verify — just extract from the text
- Keep each memory concise and actionable
- For feedback/project types, include **Why:** and **How to apply:** lines
- If nothing is worth saving, return an empty array
- **Deduplicate against the existing memories below**: if a fact refines or repeats one that already
  exists, REUSE that memory's exact filename (so it is updated in place, not duplicated). Only invent a
  new filename for genuinely new information (e.g. 'user_role.md', 'feedback_no_mocks.md').
- **Rate salience** for each: 'high' = a lasting preference/identity/decision; 'medium' = useful but
  narrower; 'low' = borderline / one-off (it will be dropped, so prefer omitting it entirely).

## Existing Memories (reuse a filename to update; do not duplicate)
${existingManifest || "(none)"}

## Recent Conversation
${recentText}`;
}

// ============================================================================
// Helpers
// ============================================================================

/** Check if the assistant made any explicit memory write (save/update/delete) this turn */
const EXPLICIT_MEMORY_WRITE_TOOLS = new Set(["memory_save", "memory_update", "memory_delete"]);

function hasExplicitMemoryWrite(messages: AppMessage[]): boolean {
  const lastAssistant = [...messages].reverse().find((m) => m.role === "assistant");
  if (!lastAssistant) return false;

  return lastAssistant.parts.some(
    (part) => "toolName" in part && EXPLICIT_MEMORY_WRITE_TOOLS.has((part as { toolName: string }).toolName),
  );
}

/** Extract text content from recent messages (last N user+assistant pairs) */
function extractRecentText(messages: AppMessage[], maxPairs: number = EXTRACT_WINDOW_PAIRS): string {
  // Take last N*2 messages (pairs of user+assistant)
  const recent = messages.slice(-maxPairs * 2);

  return recent
    .map((msg) => {
      const role = msg.role === "user" ? "User" : "Assistant";
      const textParts = msg.parts
        .filter((p): p is { type: "text"; text: string } => p.type === "text")
        .map((p) => p.text);
      return textParts.length > 0 ? `[${role}]\n${textParts.join("\n")}` : null;
    })
    .filter(Boolean)
    .join("\n\n");
}

// ============================================================================
// Gate
// ============================================================================

/**
 * Cheap pre-filter: should this turn's conversation even be handed to the extraction
 * model? Called at the enqueue site so trivial turns (a weather question, a lookup, a
 * code task with no personal context) never spin up an extraction job at all — the fix
 * for "every turn runs extraction, even asking the weather". Deterministic and free.
 *
 * Skips when the recent window has no text, or carries no durable-user marker
 * ({@link DURABLE_CUE_RE}). Conservative — errs toward analyzing; the extraction model
 * remains the final arbiter (it returns empty for anything non-durable that passes here).
 */
export function shouldExtractMemories(messages: AppMessage[]): boolean {
  const recentText = extractRecentText(messages);
  if (!recentText.trim()) return false;
  return DURABLE_CUE_RE.test(recentText);
}

// ============================================================================
// Main
// ============================================================================

export async function extractMemories(params: MemoryExtractionParams): Promise<void> {
  const { messages, memoryService, model, log = noopLogger } = params;

  try {
    // 1. Mutual exclusion: skip if agent already saved memories explicitly
    if (hasExplicitMemoryWrite(messages)) {
      log.info("memory.extraction.skipped", { reason: "explicit_memory_write" });
      return;
    }

    // 2. Extract recent conversation text
    const recentText = extractRecentText(messages);
    if (!recentText.trim()) {
      log.info("memory.extraction.skipped", { reason: "no_text_content" });
      return;
    }

    // 3. Get existing memory manifest to avoid duplicates
    const headers = await memoryService.scanMemories();
    const manifest = memoryService.formatManifest(headers);

    // 4. Call lightweight model to extract memories
    const { output } = await aiGenerateStructured({
      usageSource: "memory",
      model,
      instructions: "You are a precise memory extraction agent. Output valid JSON only.",
      prompt: buildExtractionPrompt(recentText, manifest),
      schema: extractionResultSchema,
    });

    if (!output || output.memories.length === 0) {
      log.info("memory.extraction.none", { messageCount: messages.length });
      return;
    }

    // 5. Reconcile each candidate against what's already stored — ADD / UPDATE / NOOP.
    //    This is the write-side guard against auto-extraction piling up junk:
    //      - salience 'low'                    → drop
    //      - resolves onto a MANUAL memory      → skip (never let auto overwrite a user/agent-confirmed fact)
    //      - says nothing new (equivalent)      → NOOP
    //      - near-duplicate under a new name    → overwrite the existing one in place (dedup)
    //      - genuinely new                      → add
    let added = 0;
    let updated = 0;
    let skipped = 0;
    for (const mem of output.memories) {
      if (mem.salience === "low") {
        skipped++;
        continue;
      }
      try {
        const targetFilename = reconcileTarget(mem, headers);
        const existing = await memoryService.readMemory(targetFilename);
        if (existing && (existing.source === "manual" || isEquivalent(existing, mem))) {
          skipped++;
          continue;
        }
        await memoryService.saveMemory({
          filename: targetFilename,
          name: mem.name,
          description: mem.description,
          type: mem.type,
          source: "auto",
          content: mem.content,
        });
        if (existing) updated++;
        else added++;
      } catch (err) {
        log.error("memory.extraction.save_failed", { filename: mem.filename, error: err });
      }
    }

    log.info("memory.extraction.completed", { candidates: output.memories.length, added, updated, skipped });
  } catch (err) {
    // Fire-and-forget: never throw, just log
    log.error("memory.extraction.failed", { error: err });
  }
}
