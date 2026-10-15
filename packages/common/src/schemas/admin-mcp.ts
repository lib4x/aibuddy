import { z } from "zod";

import { mcpTransportSchema } from "./mcp";

export const mcpAuthTypeSchema = z.enum(["none", "api_key", "bearer_token", "oauth", "custom"]);
export const mcpAuthFieldSchema = z.object({
  key: z
    .string()
    .regex(/^[A-Za-z_][A-Za-z0-9_]*$/)
    .max(64),
  label: z.string().trim().min(1).max(128),
  type: z.enum(["string", "password"]),
  required: z.boolean(),
  placeholder: z.string().max(500).optional(),
  helpUrl: z.union([z.literal(""), z.url({ protocol: /^https?$/ })]).optional(),
});
const fields = {
  displayName: z.string().trim().min(1).max(128),
  description: z.string().max(10000),
  icon: z.string().max(1400000),
  author: z.string().max(128),
  transport: mcpTransportSchema,
  authType: mcpAuthTypeSchema,
  authSchema: z
    .array(mcpAuthFieldSchema)
    .max(20)
    .refine(
      (value) => new Set(value.map((field) => field.key)).size === value.length,
      "Credential keys must be unique",
    ),
  sortOrder: z.number().int().min(0).max(100000),
};
export const adminCreateMcpServerSchema = z.object({
  name: z
    .string()
    .regex(/^[a-z0-9][a-z0-9_-]*$/)
    .max(64),
  ...fields,
  enabled: z.literal(false).default(false),
});
// The stable provider identifier cannot be changed after creation.
export const adminUpdateMcpServerSchema = z
  .object({ ...fields, enabled: z.boolean() })
  .partial()
  .strict();
export const adminTestMcpServerSchema = z.object({
  authType: mcpAuthTypeSchema,
  transport: mcpTransportSchema,
  credentials: z.record(z.string(), z.string()).default({}),
});
export type AdminCreateMcpServerInput = z.infer<typeof adminCreateMcpServerSchema>;
export type AdminUpdateMcpServerInput = z.infer<typeof adminUpdateMcpServerSchema>;
export type AdminTestMcpServerInput = z.infer<typeof adminTestMcpServerSchema>;
