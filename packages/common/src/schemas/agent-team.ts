import { z } from "zod";

const avatarValueSchema = z.string().trim().min(1).max(2048);
const highlightsSchema = z.array(z.string().trim().min(1).max(24)).max(3);
const examplePromptsSchema = z.array(z.string().trim().min(1).max(200)).max(6);
const membersSchema = z
  .array(
    z
      .object({
        agentSlug: z.string().trim().min(1).max(50),
        roleLabel: z.string().trim().max(30).nullish(),
      })
      // Normalize to the `AgentTeamMember` shape (roleLabel: string | null).
      .transform((m) => ({ agentSlug: m.agentSlug, roleLabel: m.roleLabel ?? null })),
  )
  .max(12);

export const createAgentTeamSchema = z.object({
  slug: z
    .string()
    .trim()
    .min(2)
    .max(80)
    .regex(/^[a-z0-9-]+$/, "Slug must be lowercase alphanumeric with hyphens"),
  name: z.string().trim().min(1).max(100),
  description: z.string().trim().max(500).optional(),
  avatar: avatarValueSchema.optional(),
  category: z.string().trim().max(30).optional(),
  highlights: highlightsSchema.optional(),
  examplePrompts: examplePromptsSchema.optional(),
  leadAgentSlug: z.string().trim().max(50).optional(),
  members: membersSchema.optional(),
});

export const updateAgentTeamSchema = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  description: z.string().trim().max(500).nullable().optional(),
  avatar: avatarValueSchema.nullable().optional(),
  category: z.string().trim().max(30).nullable().optional(),
  highlights: highlightsSchema.nullable().optional(),
  examplePrompts: examplePromptsSchema.nullable().optional(),
  leadAgentSlug: z.string().trim().max(50).nullable().optional(),
  members: membersSchema.nullable().optional(),
  isActive: z.boolean().optional(),
});
