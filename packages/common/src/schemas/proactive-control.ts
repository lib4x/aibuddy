import { z } from "zod";

export const proactiveControlIdSchema = z.uuid();

export const proactiveConversationQuerySchema = z.object({ conversationId: z.uuid() }).strict();
export const createProactiveHoldSchema = z
  .object({
    conversationId: z.uuid(),
    requirement: z.enum(["stop", "wait"]),
    reason: z.string().trim().min(1).max(2000),
    requestId: z.uuid(),
  })
  .strict();
export const releaseProactiveHoldSchema = z.object({ reason: z.string().trim().min(1).max(2000) }).strict();
export const registerProactiveOwnershipSchema = z.object({ conversationId: z.uuid(), taskId: z.uuid() }).strict();

export const reviewProactiveCoverageSchema = z
  .object({
    conversationId: z.uuid(),
    expectedStateKey: z.string().regex(/^[a-f0-9]{64}$/),
    confirmation: z.literal("historical_holds_and_ownership_reconciled"),
    note: z.string().trim().min(1).max(2000),
  })
  .strict();
