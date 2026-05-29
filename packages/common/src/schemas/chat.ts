import { z } from "zod";

import {
  CHANNEL_SLUG_MAX_LENGTH,
  CHANNEL_SLUG_PATTERN,
  CHANNEL_VISIBILITIES,
  CHAT_MEMBER_ROLES,
} from "../constants/chat";

export const createConversationSchema = z.object({
  type: z.enum(["direct", "group"]).default("direct").optional(),
  name: z.string().trim().max(255).optional(),
  agentId: z.string().optional(),
});

export const sendMessageSchema = z
  .object({
    content: z.string().trim(),
    files: z
      .array(
        z.object({
          path: z.string(),
          filename: z.string().optional(),
          mediaType: z.string().optional(),
        }),
      )
      .optional(),
  })
  .refine((v) => v.content.length > 0 || (v.files && v.files.length > 0), {
    message: "Message must have content or at least one file",
  });

export const chatMessagesQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

// ---------------------------------------------------------------------------
// Channel-specific schemas
// ---------------------------------------------------------------------------

const channelSlugSchema = z
  .string()
  .trim()
  .min(1)
  .max(CHANNEL_SLUG_MAX_LENGTH)
  .regex(
    CHANNEL_SLUG_PATTERN,
    "Slug must start with a letter or digit and contain only lowercase letters, digits, '-' or '_'",
  );

export const createChannelSchema = z.object({
  slug: channelSlugSchema,
  name: z.string().trim().max(255).optional(),
  description: z.string().trim().max(2000).optional(),
  topic: z.string().trim().max(500).optional(),
  visibility: z.enum(CHANNEL_VISIBILITIES).default("private"),
});

export const updateChannelSchema = z
  .object({
    name: z.string().trim().max(255).nullable(),
    description: z.string().trim().max(2000).nullable(),
    topic: z.string().trim().max(500).nullable(),
    visibility: z.enum(CHANNEL_VISIBILITIES),
    defaultAgentId: z.uuid().nullable(),
    nudgeAgentId: z.uuid().nullable(),
  })
  .partial();

export const addChannelMemberSchema = z
  .object({
    userId: z.string().min(1),
    agentId: z.string().min(1),
    role: z.enum(CHAT_MEMBER_ROLES).default("member"),
  })
  .partial({ userId: true, agentId: true })
  .refine((data) => Boolean(data.userId) !== Boolean(data.agentId), {
    message: "Provide exactly one of userId or agentId",
  });
