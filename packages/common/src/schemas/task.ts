import { z } from "zod";

export const messagePartSchema = z.any();

export const messageSchema = z.object({
  id: z.string(),
  role: z.enum(["user", "assistant"]),
  parts: z.array(messagePartSchema).min(1),
  metadata: z.any().optional(),
});

export const createTaskSchema = z.object({
  message: messageSchema,
  projectId: z.string().uuid().nullable().optional(),
});

export const updateTaskSchema = z.object({
  title: z.string().trim().min(1).optional(),
  isPinned: z.boolean().optional(),
  projectId: z.string().uuid().nullable().optional(),
});

export const streamTaskSchema = z.object({
  content: z.string().trim().min(1, "Content is required"),
});

export const taskMessagesQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  afterSequence: z.coerce.number().int().min(0).default(0),
});

export const taskListQuerySchema = z.object({
  projectId: z.string().uuid().optional(),
});

// Inferred types for use in contracts / services
export type CreateTaskInput = z.infer<typeof createTaskSchema>;
export type UpdateTaskInput = z.infer<typeof updateTaskSchema>;
export type StreamTaskInput = z.infer<typeof streamTaskSchema>;
