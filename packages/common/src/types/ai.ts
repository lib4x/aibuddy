/**
 * AI 相关类型定义
 *
 * 注意: ZapvolContext schema 的 .transform() 方法注入模式已移到 agent-core
 * 此文件只保留纯类型定义
 */

import type { LanguageModelUsage, UIMessage, UIMessagePart, UIMessageStreamWriter, UITools } from "ai";
import { z } from "zod";

// ============================================================================
// Tier 类型定义
// ============================================================================

export const MODEL_TIERS = ["lite", "pro", "ultra"] as const;
export type ModelTier = (typeof MODEL_TIERS)[number];

// ============================================================================
// Metadata Schema 定义
// ============================================================================

const baseMetadataSchema = z.object({
  modelId: z.string(),
  createdAt: z.number(),
});

const userMetadataSchema = baseMetadataSchema.extend({
  useMicrophone: z.boolean().default(false),
  inputMethod: z.enum(["keyboard", "voice", "paste"]).default("keyboard").optional(),
  attachmentCount: z.number().default(0).optional(),
  mcpServerIds: z.array(z.string()).optional(),
});

const assistantMetadataSchema = baseMetadataSchema.extend({
  completedAt: z.number().optional(),
  totalUsage: z.custom<LanguageModelUsage>().optional(),
  finishReason: z.string().optional(),
  generationTime: z.number().optional(),
  timeToFirstToken: z.number().optional(),
  toolCallCount: z.number().optional(),
  confidenceScore: z.number().min(0).max(1).optional(),
  aborted: z.boolean().optional(),
  abortedAt: z.number().optional(),
  error: z.any().optional(),
});

export const messageMetadataSchema = z.union([userMetadataSchema, assistantMetadataSchema]);

export type UserMetadata = z.infer<typeof userMetadataSchema>;
export type AssistantMetadata = z.infer<typeof assistantMetadataSchema>;
export type MessageMetadata = UserMetadata | AssistantMetadata;

// ============================================================================
// Agent State Keys（状态标识符，前端通过 i18n 翻译显示）
// ============================================================================

export const AgentStateKey = {
  SANDBOX_STARTING: "sandbox_starting",
  SANDBOX_READY: "sandbox_ready",
  BUILDING_CONTEXT: "building_context",
  CONNECTING_MCP: "connecting_mcp",
  BUILDING_AGENT: "building_agent",
  AGENT_RUNNING: "agent_running",
  GENERATING: "generating",
  EXECUTING: "executing",
  COMPLETED: "completed",
  ERROR: "error",
  ABORTED: "aborted",
} as const;

export type AgentStateKeyType = (typeof AgentStateKey)[keyof typeof AgentStateKey];

// ============================================================================
// Data Parts（自定义流事件）
// ============================================================================

export const DataPartEvent = {
  AGENT_INIT: "agent-init",
  AGENT_STATE: "agent-state",
  NOTIFICATION: "notification",
  TITLE_UPDATED: "title-updated",
  TOOL_STREAM: "tool-stream",
} as const;

export type DataPartEventType = (typeof DataPartEvent)[keyof typeof DataPartEvent];

export const dataPartsSchema = z.object({
  [DataPartEvent.AGENT_INIT]: z.object({}),
  [DataPartEvent.AGENT_STATE]: z.object({
    text: z.string(),
    type: z.enum(["progress", "code", "file", "thinking", "general"]),
  }),
  [DataPartEvent.NOTIFICATION]: z.object({
    message: z.string(),
    level: z.enum(["info", "warning", "error"]),
  }),
  [DataPartEvent.TITLE_UPDATED]: z.object({
    taskId: z.string(),
    title: z.string(),
  }),
  [DataPartEvent.TOOL_STREAM]: z.object({
    toolCallId: z.string(),
    chunk: z.union([
      z.object({ kind: z.literal("run-code"), type: z.literal("stdout"), line: z.string() }),
      z.object({ kind: z.literal("run-code"), type: z.literal("stderr"), line: z.string() }),
      z.object({ kind: z.literal("run-code"), type: z.literal("artifact"), data: z.unknown() }),
      z.object({ kind: z.literal("shell"), type: z.literal("stdout"), line: z.string() }),
      z.object({ kind: z.literal("shell"), type: z.literal("stderr"), line: z.string() }),
      z.object({ kind: z.literal("agent"), type: z.literal("step"), data: z.unknown() }),
    ]),
  }),
});

export type DataParts = z.infer<typeof dataPartsSchema>;

// ============================================================================
// ZapvolMessage 类型定义
// ============================================================================

/** UITools 类型占位（工具 UI 部件在各工具的 ServerToolConfig 中定义） */
type UIToolsPlaceholder = UITools;

/** Zapvol message part — UIMessagePart with DataParts */
export type ZapvolMessagePart = UIMessagePart<DataParts, UIToolsPlaceholder>;

/**
 * Zapvol 应用的完整消息类型
 *
 * 基于 UIMessage 扩展，按 role 关联对应的 Metadata 类型。
 */
type BaseZapvolMessage<Role, Meta> = Omit<UIMessage<Meta, DataParts>, "role"> & {
  role: Role;
};

export type ZapvolMessage = BaseZapvolMessage<"user", UserMetadata> | BaseZapvolMessage<"assistant", AssistantMetadata>;

export type ZapvolMessageStreamWriter = UIMessageStreamWriter<ZapvolMessage>;

export type ToolStreamChunk = DataParts[typeof DataPartEvent.TOOL_STREAM]["chunk"];
export type RunCodeStreamChunk = Extract<ToolStreamChunk, { kind: "run-code" }>;
export type ShellStreamChunk = Extract<ToolStreamChunk, { kind: "shell" }>;
export type AgentStreamChunk = Extract<ToolStreamChunk, { kind: "agent" }>;
