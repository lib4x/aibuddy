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

/**
 * Upload payload for non-multipart transports (desktop IPC, or a JSON variant).
 * The web upload route receives a zip via multipart and synthesizes this shape
 * server-side via `unzipToSkillFiles`.
 */
export const skillFileSchema = z.object({
  relPath: z.string().min(1).max(256),
  content: z.string(),
});

export const skillUploadInputSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Skill name is required")
    .max(64, "Skill name must be 64 characters or fewer"),
  files: z.array(skillFileSchema).min(1, "At least one file is required").max(64, "Too many files"),
});
