import { z } from "zod";

// Evaluation schemas moved to ai-text.ts — re-export for backward compatibility
export { promptEvaluationSchema } from "./ai-text";

export const createAgentPromptSchema = z.object({
  content: z.string().min(1).max(50000),
  /** Chinese reference translation (not sent to model) */
  contentZh: z.string().max(50000).optional(),
  note: z.string().max(500).optional(),
  /** Model override to snapshot; null or omitted = platform default */
  modelId: z.string().max(100).nullable().optional(),
  /** Tool selection to snapshot; null or omitted = all tools (tier default) */
  tools: z.array(z.string()).nullable().optional(),
  /** If true, set status to "published" immediately */
  publish: z.boolean().optional(),
  /** If true, also activate this prompt after creation (requires publish) */
  activate: z.boolean().optional(),
});

export const updateAgentPromptSchema = z.object({
  content: z.string().min(1).max(50000).optional(),
  /** Chinese reference translation (not sent to model) */
  contentZh: z.string().max(50000).nullable().optional(),
  score: z.number().int().min(0).max(100).nullable().optional(),
  note: z.string().max(500).nullable().optional(),
});

export const publishAgentPromptSchema = z.object({
  /** If true, also activate this prompt after publishing */
  activate: z.boolean().optional(),
});
