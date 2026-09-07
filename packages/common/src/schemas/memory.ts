import { z } from "zod";

export const memoryTypeSchema = z.enum(["user", "feedback", "project", "reference"]);

export const saveMemorySchema = z.object({
  filename: z
    .string()
    .trim()
    .min(1)
    .max(128)
    .describe("Filename for the memory file (e.g. 'user_role.md', 'feedback_testing.md')"),
  name: z.string().trim().min(1).max(128).describe("Human-readable memory name for the frontmatter"),
  description: z.string().trim().min(1).max(512).describe("One-line summary used for recall matching"),
  type: memoryTypeSchema.describe("Memory category: user | feedback | project | reference"),
  content: z.string().trim().min(1).max(4096).describe("Full memory content in markdown"),
});

export const recallMemorySchema = z.object({
  query: z.string().trim().min(1).max(512).describe("Search query to find relevant memories"),
});

// memory_update — full replace of an existing memory (same shape as save). The target
// must already exist; creation goes through memory_save. `source` provenance is preserved
// server-side, so it is intentionally absent here (never model-authored).
export const updateMemorySchema = z.object({
  filename: z.string().trim().min(1).max(128).describe("Filename of the existing memory to replace"),
  name: z.string().trim().min(1).max(128).describe("Human-readable memory name for the frontmatter"),
  description: z.string().trim().min(1).max(512).describe("One-line summary used for recall matching"),
  type: memoryTypeSchema.describe("Memory category: user | feedback | project | reference"),
  content: z.string().trim().min(1).max(4096).describe("Full replacement memory content in markdown"),
});

export const deleteMemorySchema = z.object({
  filename: z.string().trim().min(1).max(128).describe("Filename of the memory to delete"),
});

export type SaveMemoryInput = z.infer<typeof saveMemorySchema>;
export type RecallMemoryInput = z.infer<typeof recallMemorySchema>;
export type UpdateMemoryInput = z.infer<typeof updateMemorySchema>;
export type DeleteMemoryInput = z.infer<typeof deleteMemorySchema>;
