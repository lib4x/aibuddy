import type { UITool, UIToolInvocation } from "ai";
import { z } from "zod";

import type { AppMessagePart } from "../types/ai";

/**
 * 基础请求 Schema (复用 ai sdk 的 transport body 结构)
 */
export const messageBaseSchema = z.object({
  id: z.string(),
  trigger: z.string().optional(),
  messageId: z.string().optional(),
});

/**
 * 消息部分 Schema — 直接引用项目已定义的 AppMessagePart 类型
 */
export const messagePartSchema = z.custom<AppMessagePart>();

/**
 * 完整的消息对象 Schema (UIMessage)
 */
export const messageSchema = z.object({
  id: z.string(),
  role: z.enum(["user", "assistant"]),
  parts: z.array(messagePartSchema).min(1),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

/**
 * 工具调用 Schema — 直接引用 AI SDK 类型
 */
export const toolInvocationSchema = z.custom<UIToolInvocation<UITool>>();

/**
 * 用户消息输入 Schema
 * 用途：POST /api/tasks/:id/messages (用户发送消息)
 */
export const userMessageSchema = messageBaseSchema.extend({
  message: messageSchema,
});

/**
 * 工具执行结果输入 Schema
 * 用途：POST /api/tasks/:id/messages (工具结果回传)
 */
export const toolInvocationsSchema = messageBaseSchema.extend({
  toolInvocations: z.array(toolInvocationSchema).min(1),
});

/**
 * 统一的接收消息 Schema (Union)
 */
export const receivedMessageSchema = z.union([userMessageSchema, toolInvocationsSchema]);

/** Approval mode — see {@link TaskApprovalMode} in types/task.ts. */
export const taskApprovalModeSchema = z.enum(["ask", "auto", "full"]);

/** Planning mode — see {@link PlanningMode} in types/task.ts. */
export const planningModeSchema = z.enum(["classic", "metronome"]);

export const createTaskSchema = z.object({
  message: messageSchema,
  projectId: z.uuid().nullable().optional(),
  /** Model the task binds to (slug + provider), captured once at create. The
   *  model is a task property, not message content — the orchestrator resolves
   *  from task.model_slug and never reads per-message metadata. */
  modelSlug: z.string().optional(),
  modelProvider: z.string().optional(),
  /** Approval mode the task binds to, captured once at create. Like the model,
   *  it's a task property the orchestrator resolves from the task row — never
   *  per-message metadata — so the tool loadout stays stable across turns. */
  approvalMode: taskApprovalModeSchema.optional(),
  /** Planning mode the task binds to, captured once at create. Same posture as
   *  approvalMode: a task-level property, resolved from the task row, immutable. */
  planningMode: planningModeSchema.optional(),
  /** Knowledge-base document ids attached to the task, captured once at create.
   *  Same posture as approvalMode: a task-level property resolved from the task
   *  row, immutable across turns (the KB map is part of the cached prompt prefix).
   *  Scopes the knowledge subagent's visible set; empty/absent ⇒ subagent inactive. */
  knowledgeIds: z.array(z.string()).optional(),
});

export const updateTaskSchema = z.object({
  title: z.string().trim().min(1).optional(),
  isPinned: z.boolean().optional(),
  projectId: z.uuid().nullable().optional(),
  /** Knowledge-base docs the task uses. Unlike model/approval/planning (fixed at
   *  create), knowledge is an editable RESOURCE — updating it applies to subsequent
   *  messages (each run reads the current value); it never rewrites past turns. */
  knowledgeIds: z.array(z.string()).optional(),
});

export const streamTaskSchema = z.object({
  content: z.string().trim().min(1, "Content is required"),
});

export const taskMessagesQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  afterSequence: z.coerce.number().int().min(0).default(0),
});

export const taskListQuerySchema = z.object({
  projectId: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
  offset: z.coerce.number().int().min(0).optional(),
});

/** Body for PATCH /api/tasks/:id/messages/:messageId/feedback — set or clear
 *  the 👍/👎 rating on an assistant message. `null` clears it. */
export const setMessageFeedbackSchema = z.object({
  feedback: z.enum(["up", "down"]).nullable(),
});

/** Query for GET /api/tasks/:id/artifact-content — the workspace-absolute path
 *  of a `complete` deliverable to read as text for panel preview. */
export const artifactContentQuerySchema = z.object({
  path: z.string().min(1, "path query param required"),
});

// Inferred types for use in contracts / services
export type CreateTaskInput = z.infer<typeof createTaskSchema>;
export type UpdateTaskInput = z.infer<typeof updateTaskSchema>;
export type StreamTaskInput = z.infer<typeof streamTaskSchema>;
export type UserMessageInput = z.infer<typeof userMessageSchema>;
export type ToolInvocationsInput = z.infer<typeof toolInvocationsSchema>;
export type ReceivedMessageInput = z.infer<typeof receivedMessageSchema>;
export type SetMessageFeedbackInput = z.infer<typeof setMessageFeedbackSchema>;
