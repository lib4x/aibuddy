import { z } from "zod";

export const createAgentSchema = z.object({
  slug: z
    .string()
    .trim()
    .min(2)
    .max(50)
    .regex(/^[a-z0-9-]+$/, "Slug must be lowercase alphanumeric with hyphens"),
  name: z.string().trim().min(1).max(100),
  description: z.string().trim().max(500).optional(),
  avatar: z.string().url().optional(),
  modelId: z.string().max(100).optional(),
  instructions: z.string().max(10000).optional(),
  tools: z.array(z.string()).optional(),
  config: z.record(z.string(), z.unknown()).optional(),
});

export const updateAgentSchema = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  description: z.string().trim().max(500).nullable().optional(),
  avatar: z.string().url().nullable().optional(),
  modelId: z.string().max(100).nullable().optional(),
  instructions: z.string().max(10000).nullable().optional(),
  tools: z.array(z.string()).nullable().optional(),
  config: z.record(z.string(), z.unknown()).nullable().optional(),
  isActive: z.boolean().optional(),
});
