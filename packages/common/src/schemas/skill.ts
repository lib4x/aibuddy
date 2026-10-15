import { z } from "zod";

import type { SkillCategory } from "../types/skill";
import { SKILL_CATEGORIES } from "../types/skill";

export const skillCategorySchema = z.enum(SKILL_CATEGORIES as unknown as [SkillCategory, ...SkillCategory[]]);

const skillExamplesSchema = z
  .array(z.string().trim().min(1).max(300))
  .max(5)
  .refine(
    (examples) => examples.length === 0 || examples.length >= 3,
    "Provide 3–5 use cases, or clear this language to use the fallback.",
  );

/**
 * Admin-editable skill metadata patch (writes back to SKILL.md frontmatter).
 * Scoped to presentational fields — category + example prompts. Absent keys are
 * left unchanged; an empty array clears the field.
 */
export const skillMetaPatchSchema = z.object({
  displayName: z.string().trim().max(100).optional(),
  displayNameZh: z.string().trim().max(100).optional(),
  summary: z.string().trim().max(500).optional(),
  summaryZh: z.string().trim().max(500).optional(),
  publisher: z.string().trim().max(100).optional(),
  category: z.array(skillCategorySchema).max(7).optional(),
  examplePrompts: skillExamplesSchema.optional(),
  examplePromptsZh: skillExamplesSchema.optional(),
});

export type SkillMetaPatch = z.infer<typeof skillMetaPatchSchema>;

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
  name: z.string().trim().min(1, "Skill name is required").max(64, "Skill name must be 64 characters or fewer"),
  files: z.array(skillFileSchema).min(1, "At least one file is required").max(64, "Too many files"),
});
