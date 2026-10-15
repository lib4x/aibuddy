import { z } from "zod";

export const mcpTransportSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("stdio"),
    command: z.string().trim().min(1),
    args: z.array(z.string()).optional(),
    env: z.record(z.string(), z.string()).optional(),
  }),
  z.object({
    type: z.literal("http"),
    url: z.url({ protocol: /^https?$/ }),
    headers: z.record(z.string(), z.string()).optional(),
  }),
  z.object({
    type: z.literal("sse"),
    url: z.url({ protocol: /^https?$/ }),
    headers: z.record(z.string(), z.string()).optional(),
  }),
]);
const metadata = {
  displayName: z.string().trim().min(1).optional(),
  description: z.string().trim().max(10000).optional(),
  icon: z.string().max(1400000).optional(),
};
export const createMcpServerSchema = z
  .object({
    name: z.string().trim().min(1),
    ...metadata,
    transport: mcpTransportSchema.optional(),
    command: z.string().trim().min(1).optional(),
    args: z.array(z.string()).optional(),
    env: z.record(z.string(), z.string()).optional(),
  })
  .refine((value) => Boolean(value.transport || value.command), {
    message: "Transport is required",
    path: ["transport"],
  });
export const updateMcpServerSchema = z.object({
  name: z.string().trim().min(1).optional(),
  ...metadata,
  transport: mcpTransportSchema.optional(),
  command: z.string().trim().min(1).optional(),
  args: z.array(z.string()).optional(),
  env: z.record(z.string(), z.string()).optional(),
  enabled: z.boolean().optional(),
});

export const installMcpServerSchema = z.object({
  mcpServerId: z.uuid(),
  credentials: z.record(z.string(), z.string()).optional(),
});

export const saveMcpCredentialSchema = z.object({
  mcpServerId: z.uuid(),
  credentials: z.record(z.string(), z.string()),
});

export const deleteMcpCredentialSchema = z.object({
  mcpServerId: z.uuid(),
});

export const setMcpServerEnabledSchema = z.object({
  enabled: z.boolean(),
});

export const updateToolSettingSchema = z.object({
  toolName: z.string().min(1),
  permission: z.enum(["always_allow", "ask", "never"]),
});

export const batchUpdateToolSettingsSchema = z.object({
  settings: z.array(updateToolSettingSchema).min(1),
});
