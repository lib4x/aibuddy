import { z } from "zod";

export const installSkillSchema = z.object({
  name: z.string().trim().min(1, "Skill name is required"),
  source: z.enum(["user", "system", "marketplace"]).optional(),
});

export const updateSkillSchema = z.object({
  enabled: z.boolean().optional(),
});

export const skillDetailQuerySchema = z.object({
  source: z.enum(["user", "system", "marketplace"]).optional().default("system"),
});

export const skillFileQuerySchema = z.object({
  source: z.enum(["user", "system", "marketplace"]),
  path: z.string().min(1, "File path is required"),
});
