/**
 * Memory tool — server config.
 *
 * Provides save_memory and recall_memory tools for persistent cross-session memory.
 * Memory files are .md with YAML frontmatter, persisted via the injected MemoryService.
 *
 * If memoryService is not available on context, both tools and prompt are omitted.
 */

import { zodSchema, type LanguageModel, type ToolSet } from "ai";

import { recallMemorySchema, saveMemorySchema, type MemoryFile } from "@aibuddy/common";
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
        "Save a persistent memory available in all future conversations.",
        "Call it when the user says to remember something, corrects or confirms your approach, or when you learn durable context.",
        "type — user: role/expertise/preferences/background; feedback: a correction or confirmation on how you work; project: ongoing work/goals/decisions not in files or connected systems (dates absolute, 'Thursday' → '2026-07-16'); reference: a pointer to an external system (board, channel, dashboard, drive).",
        "For feedback and project, write content as the rule/fact, then a 'Why:' line and a 'How to apply:' line.",
        "Other fields: filename (e.g. 'user_role.md'), name (human-readable), description (one-line summary), content (markdown).",
        'Example — feedback: "Outreach needs the user\'s review before sending. Why: a prior unreviewed send drew a compliance complaint. How to apply: any externally sent message you draft."',
      ].join(" "),
      inputSchema: zodSchema(saveMemorySchema),
      execute: async (input) => {
        const { filename } = await memoryService.saveMemory({
          filename: input.filename,
          name: input.name,
          description: input.description,
          type: input.type,
          content: input.content,
        });
        return { saved: true, filename, message: `Memory "${input.name}" saved.` };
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

    return { save_memory: saveMemory, recall_memory: recallMemory };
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
    return compacted({ output: { saved: o.saved, message: o.message } });
  },
};
