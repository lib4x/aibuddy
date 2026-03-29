import { z } from "zod";

export const createApiKeySchema = z.object({
  provider: z.string().min(1, "Provider is required"),
  apiKey: z.string().min(1, "API key is required"),
  baseUrl: z.string().optional(),
});

export const validateApiKeySchema = z.object({
  provider: z.string().min(1, "Provider is required"),
  apiKey: z.string().min(1, "API key is required"),
  baseUrl: z.string().optional(),
});

export const updateApiKeySchema = z.object({
  enabled: z.boolean().optional(),
  baseUrl: z.string().nullable().optional(),
});
