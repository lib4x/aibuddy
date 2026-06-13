/**
 * Memory Extraction — automatic background extraction of memories from conversation.
 *
 * Runs fire-and-forget in onFinish callbacks (same pattern as turn-precompact).
 * Uses a lightweight model (compaction-grade, e.g. Haiku) to analyze recent messages
 * and extract durable memories.
 *
 * Mutual exclusion: if save_memory was called during the turn, extraction is skipped.
 */

import type { LanguageModel } from "ai";
import { z } from "zod";

import type { ZapvolMessage } from "@zapvol/common";
import { memoryTypeSchema } from "@zapvol/common";

import { noopLogger, type Logger } from "../../logger";
import { aiGenerateStructured } from "../ai";
import { createMemoryService } from "./memory-service";
import type { MemoryStore } from "./memory-store";

// ============================================================================
// Types
// ============================================================================

export interface MemoryExtractionParams {
  /** Full message history from onFinish */
  messages: ZapvolMessage[];
  /** Persistent memory store (sandbox / R2 / DB backend) */
  memoryStore: MemoryStore;
  /** Model factory from compactionDeps */
  createModel: (modelId: string) => LanguageModel;
  /** Lightweight model ID (e.g. haiku) */
  compactionModelId: string;
  log?: Logger;
}

// ============================================================================
// Extraction schema
// ============================================================================

const extractionResultSchema = z.object({
  memories: z
    .array(
      z.object({
        filename: z.string().describe("e.g. 'user_role.md', 'feedback_testing.md'"),
        name: z.string().describe("Human-readable memory name"),
        description: z.string().describe("One-line summary for recall matching"),
        type: memoryTypeSchema,
        content: z.string().describe("Full memory content in markdown"),
      }),
    )
    .describe("Extracted memories. Empty array if nothing worth saving."),
});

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

## What NOT to Extract
- Code patterns, architecture, or file paths (derivable from code)
- Debugging solutions (the fix is in the code)
- Ephemeral task details or current conversation context
- Generic knowledge the model already knows
- Anything already captured in existing memories below

## Rules
- Only extract information explicitly stated or strongly implied in the conversation
- Do NOT investigate or verify — just extract from the text
- Keep each memory concise and actionable
- For feedback/project types, include **Why:** and **How to apply:** lines
- If nothing is worth saving, return an empty array
- Choose descriptive filenames (e.g. 'user_role.md', 'feedback_no_mocks.md', 'project_deadline.md')

## Existing Memories (avoid duplicates)
${existingManifest || "(none)"}

## Recent Conversation
${recentText}`;
}

// ============================================================================
// Helpers
// ============================================================================

/** Check if the assistant used save_memory in this turn */
function hasExplicitMemoryWrite(messages: ZapvolMessage[]): boolean {
  const lastAssistant = [...messages].reverse().find((m) => m.role === "assistant");
  if (!lastAssistant) return false;

  return lastAssistant.parts.some(
    (part) => "toolName" in part && (part as { toolName: string }).toolName === "save_memory",
  );
}

/** Extract text content from recent messages (last N user+assistant pairs) */
function extractRecentText(messages: ZapvolMessage[], maxPairs: number = 2): string {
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
// Main
// ============================================================================

export async function extractMemories(params: MemoryExtractionParams): Promise<void> {
  const { messages, memoryStore, createModel, compactionModelId, log = noopLogger } = params;

  try {
    // 1. Mutual exclusion: skip if agent already saved memories explicitly
    if (hasExplicitMemoryWrite(messages)) {
      log.info("memory.extraction.skipped", { reason: "explicit_save_memory_called" });
      return;
    }

    // 2. Extract recent conversation text
    const recentText = extractRecentText(messages);
    if (!recentText.trim()) {
      log.info("memory.extraction.skipped", { reason: "no_text_content" });
      return;
    }

    // 3. Get existing memory manifest to avoid duplicates
    const memoryService = createMemoryService({ store: memoryStore, log });
    const headers = await memoryService.scanMemories();
    const manifest = memoryService.formatManifest(headers);

    // 4. Call lightweight model to extract memories
    const model = createModel(compactionModelId);
    const { output } = await aiGenerateStructured({
      model,
      system: "You are a precise memory extraction agent. Output valid JSON only.",
      prompt: buildExtractionPrompt(recentText, manifest),
      schema: extractionResultSchema,
    });

    if (!output || output.memories.length === 0) {
      log.info("memory.extraction.none", { messageCount: messages.length });
      return;
    }

    // 5. Save extracted memories
    for (const mem of output.memories) {
      try {
        await memoryService.saveMemory({
          filename: mem.filename,
          name: mem.name,
          description: mem.description,
          type: mem.type,
          content: mem.content,
        });
      } catch (err) {
        log.error("memory.extraction.save_failed", { filename: mem.filename, error: err });
      }
    }

    log.info("memory.extraction.completed", {
      extracted: output.memories.length,
      filenames: output.memories.map((m) => m.filename),
    });
  } catch (err) {
    // Fire-and-forget: never throw, just log
    log.error("memory.extraction.failed", { error: err });
  }
}
