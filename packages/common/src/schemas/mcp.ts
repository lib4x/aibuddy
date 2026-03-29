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
  mcpServerId: z.string().uuid(),
  credentials: z.record(z.string(), z.string()).optional(),
});

export const saveMcpCredentialSchema = z.object({
  mcpServerId: z.string().uuid(),
  credentials: z.record(z.string(), z.string()),
});

export const deleteMcpCredentialSchema = z.object({
  mcpServerId: z.string().uuid(),
});
