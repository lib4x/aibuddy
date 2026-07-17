import { z } from "zod";

export const createMcpServerSchema = z.object({
  name: z.string().trim().min(1, "Name is required"),
  description: z.string().trim().optional(),
  command: z.string().trim().min(1, "Command is required"),
  args: z.array(z.string()).optional(),
  env: z.record(z.string(), z.string()).optional(),
});

export const updateMcpServerSchema = z.object({
  name: z.string().trim().min(1).optional(),
  description: z.string().trim().optional(),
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
