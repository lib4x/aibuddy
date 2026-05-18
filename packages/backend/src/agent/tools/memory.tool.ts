/**
 * Memory tool — server config.
 *
 * Provides save_memory and recall_memory tools for persistent cross-session memory.
 * Memory files are .md with YAML frontmatter, stored in a dedicated Memory Sandbox.
 *
 * If memorySandbox is not available on context, both tools and prompt are omitted.
 */

import { tool, zodSchema } from "ai";

import { recallMemorySchema, saveMemorySchema } from "@zapvol/common";

import type { ZapvolContext } from "../context";
import { createMemoryService, MEMORY_TOOL_INSTRUCTIONS } from "../memory";
import type { ServerToolConfig } from "./types";

export const memoryServerConfig: ServerToolConfig = {
  name: "memory",

  prompt: async (context: ZapvolContext) => {
    if (!context.toolDeps.memorySandbox) return "";
    return MEMORY_TOOL_INSTRUCTIONS;
  },

  createTools: async (context: ZapvolContext) => {
    if (!context.toolDeps.memorySandbox) return {};

    const memoryService = createMemoryService({ sandbox: context.toolDeps.memorySandbox });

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
        const headers = await memoryService.scanMemories();
        const query = input.query.toLowerCase();

        // Phase 2: keyword matching on name + description
        // Phase 4 will upgrade to LLM sideQuery selection
        const matched = headers
          .filter((h) => h.description.toLowerCase().includes(query) || h.name.toLowerCase().includes(query))
          .slice(0, 5);

        const memories = (
          await Promise.all(
            matched.map(async (h) => {
              const file = await memoryService.readMemory(h.filename);
              return file ? { filename: h.filename, description: h.description, content: file.content } : null;
            }),
          )
        ).filter((m): m is NonNullable<typeof m> => m !== null);

        return {
          memories,
          message: memories.length > 0 ? `Found ${memories.length} relevant memories.` : "No relevant memories found.",
        };
      },
    });

    return { save_memory: saveMemory, recall_memory: recallMemory };
  },

  compact: (_toolName, _input, output) => {
    const o = output as Record<string, unknown>;
    if ("memories" in o) {
      const memories = o.memories as unknown[];
      return { output: { memoryCount: memories.length, message: o.message } };
    }
    return { output: { saved: o.saved, message: o.message } };
  },

  toClientOutput: (output) => {
    const o = output as Record<string, unknown>;
    if ("memories" in o) {
      const memories = o.memories as unknown[];
      return { memoryCount: memories.length, message: o.message };
    }
    return output;
  },
};
