import { z } from "zod";

export const createConversationSchema = z.object({
  type: z.enum(["direct", "group"]).default("direct").optional(),
  name: z.string().trim().max(255).optional(),
  agentId: z.string().uuid().optional(),
});

export const sendMessageSchema = z.object({
  content: z.string().trim().min(1, "Message content is required"),
});

export const chatMessagesQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
});
