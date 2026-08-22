import { z } from "zod";

import { reasoningEffortSchema } from "../types/ai";

/** POST /api/models/user body — create (or upsert) a BYOK model. */
export const createUserModelSchema = z.object({
  provider: z.string().min(1),
  modelId: z.string().min(1),
  displayName: z.string().min(1),
  contextWindow: z.number().int().positive(),
  maxOutput: z.number().int().positive(),
  inputPrice: z.number().min(0),
  outputPrice: z.number().min(0),
  cacheWritePrice: z.number().min(0).optional(),
  cacheReadPrice: z.number().min(0).optional(),
  reasoningEffort: reasoningEffortSchema.optional(),
});

/** PATCH /api/models/user/:id body — partial update of a BYOK model. */
export const updateUserModelSchema = z.object({
  modelId: z.string().min(1).optional(),
  displayName: z.string().min(1).optional(),
  contextWindow: z.number().int().positive().optional(),
  maxOutput: z.number().int().positive().optional(),
  inputPrice: z.number().min(0).optional(),
  outputPrice: z.number().min(0).optional(),
  cacheWritePrice: z.number().min(0).optional(),
  cacheReadPrice: z.number().min(0).optional(),
  reasoningEffort: reasoningEffortSchema.optional(),
});

/** POST /api/models/lookup body — resolve model metadata from OpenRouter. */
export const modelLookupSchema = z.object({ modelId: z.string().min(1) });
