/**
 * AI 相关类型定义
 *
 * 注意: RuntimeContext schemas 的 .transform() 方法注入模式已移到 agent-core
 * 此文件只保留纯类型定义
 */

import type { LanguageModelUsage, UIMessage, UIMessagePart, UIMessageStreamWriter, UITools } from "ai";
import { z } from "zod";

// ============================================================================
// Tier 类型定义
// ============================================================================

// Tier is PURELY a quota bucket (credit allotment + refill cadence). It gates NOTHING
// about capability — models, skills, tools, and agent behavior are identical across all
// tiers (see the capability-universal decision). `free` is the lowest quota bucket and the
// default for new self-signups (small daily allotment); lite/pro/ultra are monthly.
export const USER_TIERS = ["free", "lite", "pro", "ultra"] as const;
export type UserTier = (typeof USER_TIERS)[number];

// ============================================================================
// Metadata Schema 定义
// ============================================================================

const baseMetadataSchema = z.object({
  createdAt: z.number(),
});

/**
 * 思考模式档位 —— 映射到 AI SDK 标准化的 `reasoning` call setting(provider 按模型自动映射:
 * 新 Claude → adaptive thinking、老 Claude → enabled+budget、OpenAI → o-series effort)。
 * `"none"` = 关(模型不 think);其余为开启并指定 effort;`"provider-default"` = 跟随模型默认。
 *
 * canonical 定义在此(pure type + schema);`@aibuddy/core` 的 agent 层从这里 re-export,
 * 保持依赖方向(backend → common)。
 */
export const reasoningEffortSchema = z.enum(["provider-default", "none", "minimal", "low", "medium", "high", "xhigh"]);
export type ReasoningEffort = z.infer<typeof reasoningEffortSchema>;

/** Narrow an unknown (per-message metadata field) to a {@link ReasoningEffort}. */
export function isReasoningEffort(x: unknown): x is ReasoningEffort {
  return reasoningEffortSchema.safeParse(x).success;
}

// User-message metadata no longer carries the model — the model is a task-level
// binding (task.model_slug), set as an explicit creation param, not message
// content. See task-orchestrator / createTaskSchema.
const userMetadataSchema = baseMetadataSchema.extend({
  useMicrophone: z.boolean().default(false),
  inputMethod: z.enum(["keyboard", "voice", "paste"]).default("keyboard").optional(),
  attachmentCount: z.number().default(0).optional(),
  mcpServerIds: z.array(z.string()).optional(),
  /**
   * @deprecated 思考档位已改为模型属性(admin/BYOK 在模型行上配置的 `reasoningEffort`),
   * 由 resolveModel → buildRuntimeConfig 派生,不再从消息 metadata 读取。此字段保留为 optional
   * 仅为兼容历史消息的重解析,无任何 reader。
   */
  reasoning: reasoningEffortSchema.optional(),
});

// Assistant metadata keeps `modelId` — the per-message provenance of what
// actually generated the answer (read by the message footer).
// Timestamp timeline: createdAt → streamCreatedAt → firstTokenAt → completedAt
const assistantMetadataSchema = baseMetadataSchema.extend({
  modelId: z.string(),
  streamCreatedAt: z.number().optional(),
  firstTokenAt: z.number().optional(),
  completedAt: z.number().optional(),
  // Result
  finishReason: z.string().optional(),
  totalUsage: z.custom<LanguageModelUsage>().optional(),
  toolCallCount: z.number().optional(),
  confidenceScore: z.number().min(0).max(1).optional(),
  // Abort / Error
  aborted: z.boolean().optional(),
  error: z.any().optional(),
});

/**
 * Meta role 消息 metadata —— 压缩标记(compact_boundary)专用。
 *
 * `meta` role 不是给模型的 system prompt,而是 aibuddy 内部记账(压缩标记等)。
 * 这类消息不进入 LLM 入参,buildTurnInput 的 splitTurnsAndTail 会跳过。
 *
 * subtype 作 discriminator(目前只有 `compact_boundary`,未来可加其他内部 marker)。
 * rounds[] 是累积分区(从旧到新),由 finalizeTurn 一次写完;后续 buildTurnInput
 * 始终只读最近一条压缩标记即拿全压缩态。
 */
const compactBoundaryMetadataSchema = z.object({
  createdAt: z.number(),
  subtype: z.literal("compact_boundary"),
  /** 此压缩标记之前所有被压缩 turn 的累积分区(从旧到新)。assistantId 关联 Compaction(summary 内容仓库)。 */
  turns: z.array(
    z.object({
      assistantId: z.string(),
      status: z.enum(["summary", "dropped"]),
      originalTokens: z.number(),
      summaryTokens: z.number(),
    }),
  ),
  /** 触发链路:setup phase / 步内 turn replace / K_RECENT 降级 / tool drop。 */
  triggeredBy: z.enum(["setup", "turn_replace", "k_recent_degrade", "tool_drop"]),
  /** 触发当时的 input tokens(精确,来自 onStepEnd 末步 usage)。观测用,不参与决策。 */
  preTokens: z.number(),
});

/** Meta role 的 metadata —— 目前只有压缩标记一种 subtype,未来扩展靠 union。 */
const metaMetadataSchema = compactBoundaryMetadataSchema;

export const messageMetadataSchema = z.union([userMetadataSchema, assistantMetadataSchema, metaMetadataSchema]);

export type UserMetadata = z.infer<typeof userMetadataSchema>;
export type AssistantMetadata = z.infer<typeof assistantMetadataSchema>;
export type CompactBoundaryMetadata = z.infer<typeof compactBoundaryMetadataSchema>;
export type MetaMetadata = z.infer<typeof metaMetadataSchema>;
export type MessageMetadata = UserMetadata | AssistantMetadata | MetaMetadata;

// ============================================================================
// Agent State Keys（状态标识符，前端通过 i18n 翻译显示）
// ============================================================================

export const AgentStateKey = {
  AGENT_BUILDING: "agent_building",
  CONTEXT_BUILDING: "context_building",
  MCP_CONNECTING: "mcp_connecting",
  AGENT_RUNNING: "agent_running",
  COMPACTING: "compacting",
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
  SUBAGENT_TRACE: "subagent-trace",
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
      z.object({ kind: z.literal("shell"), type: z.literal("stdout"), line: z.string() }),
      z.object({ kind: z.literal("shell"), type: z.literal("stderr"), line: z.string() }),
      z.object({ kind: z.literal("agent"), type: z.literal("step"), data: z.unknown() }),
    ]),
  }),
  // Persisted (non-transient) execution trace of a `task` subagent, keyed by the
  // task tool call — the subagent's COMPLETE UIMessage parts (assembled backend-side
  // via readUIMessageStream), so the panel renders the standard message with the same
  // MessageBody renderer the chat uses. `parts` is `unknown[]` because a precise
  // `AppMessagePart[]` type would be circular (AppMessagePart ⊃ DataParts ⊃ this) —
  // the client casts at the render boundary, mirroring the team's `memberParts`.
  // Survives reload; stripped from model input as a data part.
  [DataPartEvent.SUBAGENT_TRACE]: z.object({
    toolCallId: z.string(),
    parts: z.array(z.unknown()),
  }),
});

export type DataParts = z.infer<typeof dataPartsSchema>;

// ============================================================================
// AppMessage 类型定义
// ============================================================================

/** UITools 类型占位（工具 UI 部件在各工具的 ServerToolConfig 中定义） */
type UIToolsPlaceholder = UITools;

/** App message part — UIMessagePart with DataParts */
export type AppMessagePart = UIMessagePart<DataParts, UIToolsPlaceholder>;

/**
 * Path 型 file part —— 沙箱上传的附件。
 *
 * 标准 AI SDK `FileUIPart` 用 `url`（data/blob URL）承载字节；Aibuddy 的附件在 compose 时
 * 已 staged 到沙箱，part 只带 workspace-relative `path`（+ `uploadId` 供 run-start
 * `seedUploadsIntoSandbox` 定位 staged 字节）。run 时 `sanitizeFileParts` 把它内联成 text
 * 引用喂给模型；字节经 seeding 落沙箱，agent 用 `read_file` 按需读取。
 *
 * 这是项目对标准 `UIMessagePart` 联合的扩展，无法用标准类型精确表示 —— 故在此显式声明，
 * 让落库 / 转换 / 校验各处共用同一事实来源，而不是各自 `as any`。
 */
export const appFilePartSchema = z.object({
  type: z.literal("file"),
  path: z.string(),
  filename: z.string().optional(),
  mediaType: z.string().optional(),
  uploadId: z.string().optional(),
});

export type AppFilePart = z.infer<typeof appFilePartSchema>;

/** 是否为 path 型 file part（沙箱上传），区别于标准 url 型 `FileUIPart`。 */
export function isPathFilePart(part: { type?: string }): part is AppFilePart {
  return part.type === "file" && typeof (part as { path?: unknown }).path === "string";
}

/**
 * 应用的完整消息类型
 *
 * 基于 UIMessage 扩展，按 role 关联对应的 Metadata 类型。
 */
type AppBaseMessage<Role, Meta> = Omit<UIMessage<Meta, DataParts>, "role"> & {
  role: Role;
};

/**
 * App message union — 三种 role:
 *   user        — 用户输入
 *   assistant   — 模型响应(含 tool calls)
 *   meta        — aibuddy 内部记账(目前唯一用途:压缩标记 compact_boundary)。
 *                 不是 LLM 的 system prompt —— buildTurnInput 在 splitTurnsAndTail
 *                 跳过 meta role,从不进 LLM 入参。
 */
export type AppMessage =
  | AppBaseMessage<"user", UserMetadata>
  | AppBaseMessage<"assistant", AssistantMetadata>
  | AppBaseMessage<"meta", MetaMetadata>;

/** 类型守卫 — 是否为压缩标记(compact_boundary)。其它 meta message(若未来出现)return false。 */
export function isCompactBoundaryMessage(msg: AppMessage): msg is AppBaseMessage<"meta", CompactBoundaryMetadata> {
  return msg.role === "meta" && msg.metadata?.subtype === "compact_boundary";
}

/**
 * AppMessage 的 AI-SDK 兼容子集 —— 仅 user / assistant 变体(role 类型在
 * UIMessage 接受的 `system | user | assistant` 内)。
 *
 * 用途:所有跟 AI SDK 类型(UIMessageStreamWriter / ChatAddToolOutputFunction /
 * toUIMessageStream / toModelMessages)对接的地方,声明 AppUIMessage 而不是
 * 完整 AppMessage —— 后者含 meta role,不被 AI SDK 接受。
 *
 * meta 是 aibuddy 内部 marker,LLM 路径在 splitTurnsAndTail 已经过滤,
 * 到 AI SDK 边界时数组里不会有 meta。`asUIMessages` 用作运行时 narrow + 类型 cast。
 */
export type AppUIMessage = AppBaseMessage<"user", UserMetadata> | AppBaseMessage<"assistant", AssistantMetadata>;

/** Narrow AppMessage[] 到 AI SDK 兼容子集,运行时过滤 meta + 类型 cast。 */
export function asUIMessages(messages: readonly AppMessage[]): AppUIMessage[] {
  return messages.filter((m): m is AppUIMessage => m.role !== "meta");
}

export type AppMessageStreamWriter = UIMessageStreamWriter<AppUIMessage>;

export type ToolStreamChunk = DataParts[typeof DataPartEvent.TOOL_STREAM]["chunk"];
export type ShellStreamChunk = Extract<ToolStreamChunk, { kind: "shell" }>;
export type AgentStreamChunk = Extract<ToolStreamChunk, { kind: "agent" }>;
