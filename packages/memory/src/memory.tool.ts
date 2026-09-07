/**
 * Memory tool — server config.
 *
 * Provides memory_save / memory_recall / memory_update / memory_delete for persistent
 * cross-session memory. Memory files are .md with YAML frontmatter, persisted via the
 * injected MemoryService. `source` provenance is injected here (manual), never model-authored.
 *
 * If memoryService is not available on context, all tools and the prompt are omitted.
 */

import { zodSchema, type LanguageModel, type ToolSet } from "ai";

import {
  deleteMemorySchema,
  recallMemorySchema,
  saveMemorySchema,
  updateMemorySchema,
  type MemoryFile,
} from "@aibuddy/common";
import { compacted, defineTool } from "@aibuddy/tool";
import type { GroupToolConfig } from "@aibuddy/tool";

import { MEMORY_TOOL_INSTRUCTIONS } from "./memory-prompts";
import { findRelevantMemories } from "./memory-recall";
import type { MemoryService } from "./memory-service";

interface MemoryToolDeps {
  memoryService?: MemoryService;
  memoryRecallModel?: LanguageModel;
}

export const memoryServerConfig: GroupToolConfig<MemoryToolDeps> = {
  name: "memory",

  instructions: async (deps) => {
    if (!deps.memoryService) return "";
    return MEMORY_TOOL_INSTRUCTIONS;
  },

  createTools: async (deps): Promise<ToolSet> => {
    const memoryService = deps.memoryService;
    if (!memoryService) return {};
    const memoryRecallModel = deps.memoryRecallModel;

    const saveMemory = defineTool({
      description: [
        "Create a new persistent memory available in all future conversations.",
        "Call it when the user says to remember something, corrects or confirms your approach, or when you learn durable context.",
        "The filename must be new — to revise an existing memory use memory_update instead.",
        "type — user: role/expertise/preferences/background; feedback: a correction or confirmation on how you work; project: ongoing work/goals/decisions not in files or connected systems (dates absolute, 'Thursday' → '2026-07-16'); reference: a pointer to an external system (board, channel, dashboard, drive).",
        "For feedback and project, write content as the rule/fact, then a 'Why:' line and a 'How to apply:' line.",
        "Other fields: filename (e.g. 'user_role.md'), name (human-readable), description (one-line summary), content (markdown).",
        'Example — feedback: "Outreach needs the user\'s review before sending. Why: a prior unreviewed send drew a compliance complaint. How to apply: any externally sent message you draft."',
      ].join(" "),
      inputSchema: zodSchema(saveMemorySchema),
      execute: async (input) => {
        const { filename } = await memoryService.createMemory({
          filename: input.filename,
          name: input.name,
          description: input.description,
          type: input.type,
          source: "manual",
          content: input.content,
        });
        return { saved: true, filename, message: `Memory "${input.name}" saved.` };
      },
    });

    const updateMemory = defineTool({
      description: [
        "Revise an existing memory, replacing its content in full. The filename must already exist.",
        "Call it to keep memory current — when a remembered fact changes, a preference is refined, or a project moves on.",
        "Provide the complete replacement (name, description, type, content); recall the memory first if you need its current text.",
        "To record something brand new, use memory_save; to remove an obsolete memory, use memory_delete.",
      ].join(" "),
      inputSchema: zodSchema(updateMemorySchema),
      execute: async (input) => {
        const { filename } = await memoryService.updateMemory(input.filename, {
          name: input.name,
          description: input.description,
          type: input.type,
          content: input.content,
        });
        return { saved: true, filename, message: `Memory "${input.name}" updated.` };
      },
    });

    const deleteMemory = defineTool({
      description: [
        "Delete a memory permanently. Call it when a remembered fact is obsolete, wrong, or the user asks you to forget it.",
        "Prefer memory_update when the memory should be corrected rather than removed.",
      ].join(" "),
      inputSchema: zodSchema(deleteMemorySchema),
      execute: async (input) => {
        await memoryService.deleteMemory(input.filename);
        return { deleted: true, filename: input.filename, message: `Memory "${input.filename}" deleted.` };
      },
    });

    const recallMemory = defineTool({
      description: [
        "Search and retrieve memories from past conversations.",
        "Call it when a request might turn on saved context — a user preference, a prior decision, a project convention — before assuming defaults.",
      ].join(" "),
      inputSchema: zodSchema(recallMemorySchema),
      execute: async (input) => {
        // Preferred: an LLM selects the relevant memories by MEANING over the manifest (semantic,
        // not lexical). Fallback (isolated paths without a side model): keyword substring match.
        let files: MemoryFile[];
        if (memoryRecallModel) {
          files = await findRelevantMemories({ query: input.query, memoryService, model: memoryRecallModel });
        } else {
          const headers = await memoryService.scanMemories();
          const q = input.query.toLowerCase();
          const matched = headers
            .filter((h) => h.description.toLowerCase().includes(q) || h.name.toLowerCase().includes(q))
            .slice(0, 5);
          files = (await Promise.all(matched.map((h) => memoryService.readMemory(h.filename)))).filter(
            (m): m is MemoryFile => m !== null,
          );
        }

        const memories = files.map((f) => ({ filename: f.filename, description: f.description, content: f.content }));
        return {
          memories,
          message: memories.length > 0 ? `Found ${memories.length} relevant memories.` : "No relevant memories found.",
        };
      },
    });

    return {
      memory_save: saveMemory,
      memory_recall: recallMemory,
      memory_update: updateMemory,
      memory_delete: deleteMemory,
    };
  },

  // Model-context reduction only — a later turn doesn't need the recalled bodies re-fed, just the
  // count. This is independent of the client projection: the client receives the raw output (full
  // `memories`) so the chat card can show WHICH memories were surfaced (no `toClientOutput` reducer).
  compact: ({ output }) => {
    const o = output as Record<string, unknown>;
    if ("memories" in o) {
      const memories = o.memories as unknown[];
      return compacted({ output: { memoryCount: memories.length, message: o.message } });
    }
    if ("deleted" in o) {
      return compacted({ output: { deleted: o.deleted, message: o.message } });
    }
    return compacted({ output: { saved: o.saved, message: o.message } });
  },
};
