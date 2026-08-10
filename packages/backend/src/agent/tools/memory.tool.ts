/**
 * Memory tool — server config.
 *
 * Provides save_memory and recall_memory tools for persistent cross-session memory.
 * Memory files are .md with YAML frontmatter, persisted via the injected MemoryService.
 *
 * If memoryService is not available on context, both tools and prompt are omitted.
 */

import { tool, zodSchema, type ToolSet } from "ai";

import { recallMemorySchema, saveMemorySchema, type MemoryFile } from "@aibuddy/common";

import { findRelevantMemories, MEMORY_TOOL_INSTRUCTIONS } from "../memory";
import { compacted } from "./tool-compact-helpers";
import type { ServerToolConfig, ToolBuildDeps } from "./types";

export const memoryServerConfig: ServerToolConfig = {
  name: "memory",

  instructions: async (deps: ToolBuildDeps) => {
    if (!deps.memoryService) return "";
    return MEMORY_TOOL_INSTRUCTIONS;
  },

  createTools: async (deps: ToolBuildDeps): Promise<ToolSet> => {
    const memoryService = deps.memoryService;
    if (!memoryService) return {};
    const createSideModel = deps.createSideModel;

    const saveMemory = tool({
      description: [
        "Save a persistent memory that will be available across all future conversations.",
        "Use when the user asks you to remember something, or when you learn important preferences, corrections, or context.",
        "Fields: filename (e.g. 'user_role.md'), name (human-readable), description (one-line summary), type (user|feedback|project|reference), content (markdown).",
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

    const recallMemory = tool({
      description: [
        "Search and retrieve relevant memories from past conversations.",
        "Use when the user's request might benefit from previously saved context, preferences, or project information.",
      ].join(" "),
      inputSchema: zodSchema(recallMemorySchema),
      execute: async (input) => {
        // Preferred: an LLM selects the relevant memories by MEANING over the manifest (semantic,
        // not lexical). Fallback (isolated paths without a side model): keyword substring match.
        let files: MemoryFile[];
        if (createSideModel) {
          files = await findRelevantMemories({ query: input.query, memoryService, createModel: createSideModel });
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
