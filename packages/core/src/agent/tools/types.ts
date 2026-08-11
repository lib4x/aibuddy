/**
 * Tool execution-side types — backend-only contracts that close over `RuntimeContext`.
 *
 * These types live in backend (not common) because they reference runtime-bound
 * capabilities (sandbox, browser bridge, stream writer) that are not portable to
 * the client. Common keeps the schema-side `BaseToolConfig` and the React-side
 * UI prop types; backend keeps the execution + compaction surface.
 */

import type { LanguageModel, ToolSet } from "ai";
import type { z } from "zod";

import type { BrowserBridge } from "../../infra/browser-bridge";
import type { ISandbox } from "../../infra/sandbox";
import type { ToolCompactionRepository } from "../../repositories/compaction-repository";
import type { DeliveryService } from "../../services/delivery-service";
import type { KanbanService } from "../../services/kanban-service";
import type { KnowledgeService } from "../../services/knowledge-service";
import type { MemoryService } from "../memory";
import type { ToolDiscoveryPool } from "../tool-discovery";
import type { SubagentDefinition } from "../types";

/**
 * 注入的**服务能力** —— composition root 经 `runAgentLoop` 的 `toolServices` 参数注入(**不再**挂运行时
 * context)。"presence enables the X tool" 统一语义:tier 不开某 tool 时对应字段缺省,工具在 createTools
 * 里返回 {} 被剔除。是 `ToolBuildDeps` 的服务子集,单独成型以便 caller 只交服务、不碰构造期身份拼装。
 */
export interface AgentToolServices {
  memoryService?: MemoryService;
  browserBridge?: BrowserBridge;
  kanbanService?: KanbanService;
  /** Enables the `search_knowledge` tool. Absent → tool omitted from the loadout. */
  knowledgeService?: KnowledgeService;
  /** Aggregates `complete` deliverables (materialize bytes + index). Absent → delivery not recorded. */
  deliveryService?: DeliveryService;
  waitAndResume?: (input: { delaySeconds: number; prompt: string }) => Promise<{ scheduleId: string; willRunAt: Date }>;
  subagentDefs?: SubagentDefinition[];
}

/**
 * 工具**构造期**(prompt / createTools)注入的依赖 —— 与运行时状态分离:构造期只认 deps,运行时
 * (execute)从 `options.context`(= ToolLoopAgent 的 runtimeContext)拿 taskId / sandbox / todos…。
 *
 * 装两类:①注入的服务(见 `AgentToolServices`,由 `runAgentLoop` 的 `toolServices` 注入);
 * ②少量构造期就要的身份(userId / toolKeys / sandbox / toolDiscovery / teamRole)—— 因为
 * `prompt` 没有 execute 兜底,view-skill / kanban / shell 在构造期就要它们。由 `buildAgentInputs` 从
 * params.toolServices + context 身份组装后注入。全 optional:对应能力未启用时缺省。
 */
export interface ToolBuildDeps extends AgentToolServices {
  /** durable tool-compaction store presence —— gates `view_tool_call`(压缩活跃时才注册恢复工具)。 */
  toolCompactionRepo?: ToolCompactionRepository;
  userId?: string;
  toolKeys?: readonly string[];
  /** 构造期就需要沙箱的场景(shell.prompt 按平台生成指令);运行时沙箱仍走 execute 的 options.context。 */
  sandbox?: ISandbox;
  /** MCP 工具发现池(tool-search 构造期建 prompt / gate;池对象引用稳定,execute 复用同一引用)。 */
  toolDiscovery?: ToolDiscoveryPool;
  /**
   * team 角色 —— 构造期 gate 用的最小信号(无需完整 TeamContext):undefined = 无 team(不注册 team 工具)、
   * "member" = 成员(不给 Lead prompt)、"lead" = Lead。完整 team 身份运行时由 execute 从 options.context.team 拿。
   */
  teamRole?: "lead" | "member";
  /**
   * Provider-key-aware 模型工厂 —— 工具在 execute 里做 side-query 用(目前:recall_memory 按
   * `MEMORY_RECALL_MODEL_ID` 实例化一个便宜快模型做相关性选择)。由 `buildAgentInputs` 从
   * `config.compactionProviderKeys` 绑定;隔离路径(单测等)可缺省 → 工具回落到非 LLM 兜底。
   * 惰性:调用才实例化模型。
   */
  createSideModel?: (modelId: string) => LanguageModel;
}

// ============================================================
// Compaction hook —— 工具压缩钩子的入参 / 出参 / 注入能力
// ============================================================

/**
 * 工具 `compact` 钩子的结果。判别式 `kind` 显式区分两类结果(取代旧的 `undefined`=跳过 sentinel):
 *   - `"trim"` / `"llm"` —— **已压缩**,带 `input?` / `output?` 削减形态。`kind` 即压缩手段(透传进 v3 快照的
 *     `method` 作审计):`trim` = 确定性截断 / 切片(grep/glob/ls、shell cap 等,廉价可复现);`llm` = 调 `llm`
 *     原语跑模型摘要(费一次调用、有损)。
 *   - `"drop"` —— 工具**显式声明本次产物用过即弃**(payload 省略)。压缩层把它**真清理**成极简空壳(保 toolName /
 *     toolCallId 维持 tool pair,input + output 内容全 elide),**不 offload、不给 `view_tool_call`**:裸 I/O 仍在
 *     task_message 供 admin/replay,模型侧彻底消失、无从召回。drop 是工具**主动选择**,压缩层**从不**擅自 drop 没这么
 *     声明的工具。与 trim/llm(保要点 + 可恢复)互为两极。
 *   - `"skip"` —— 工具这次**不压**(payload 省略)。压缩层**不动**它、**不回落 drop**;预算真扛不住时由 fold
 *     (summary)这个唯一地板连它一起收。没定义 `compact` 的工具等同 skip。
 *
 * 结果尺寸不在此:压缩层对削减后的 part 自行 `estimateTokens`(见 v3 tool-shrinker),工具无需上报。
 * 用 `compacted()` / `dropCompaction` / `skipCompaction`(见 tool-compact-helpers)构造,不要手写字面量。
 */
export interface ToolCompactedResult {
  kind: "trim" | "llm" | "drop" | "skip";
  input?: Record<string, unknown>;
  output?: Record<string, unknown>;
}

/**
 * 工具压缩用的 LLM 原语（需要时才用）—— 用压缩模型跑一次结构化输出,内部含主 → 兜底 fallback + abortSignal。
 * 无模型可用 / 两档都失败 → null,调用方据此降级到纯结构化压缩。由压缩层 `makeCompactLlm` 绑定模型配置后注入,
 * 工具不接触模型工厂 / model id / signal。
 */
export type ToolCompactLlm = <T>(params: {
  schema: z.ZodType<T>;
  instructions: string;
  prompt: string;
}) => Promise<T | null>;

/**
 * 工具 `compact` 钩子的入参。确定性压缩只解构 `output`（或 `input`）;需要 LLM 的工具再取 `llm`。
 * 用一个 bag 而非位置参:多数钩子只取自己要的字段(无 `_` 占位),且将来要加注入能力是加字段、不破坏现有钩子。
 */
export interface ToolCompactParams<TInput = Record<string, unknown>, TOutput = Record<string, unknown>> {
  toolName: string;
  input: TInput;
  output: TOutput;
  llm: ToolCompactLlm;
}

/** `normalize` 钩子入参:一次**已完成**的 HITL 交互(input=问题/提示,output=用户的答复)。 */
export interface ToolNormalizeParams<TInput = Record<string, unknown>, TOutput = Record<string, unknown>> {
  toolName: string;
  input: TInput;
  output: TOutput;
}

// ============================================================
// ServerToolConfig — execution contract for a tool (group)
// ============================================================

export interface ServerToolConfig<TInput extends z.ZodTypeAny = z.ZodTypeAny, TOutput = unknown> {
  // ── Identity & registration ─────────────────────────────────
  name: string;
  /** 单工具配置才需要；工具组在 createTools() 里给每个 tool({ inputSchema }) 各自声明。 */
  inputSchema?: TInput;

  // ── Per-turn exposure (called every agent turn) ───────────
  // 只收构造期依赖 `deps`(见 ToolBuildDeps),不收 context —— 运行时状态由 execute 从 options.context 拿。
  // 返回值注入 system prompt 的 Layer-2 工具段(见 instructions-builder),与 core instructions 同层,故名 instructions。
  instructions: (deps: ToolBuildDeps) => Promise<string>;
  createTools: (deps: ToolBuildDeps) => Promise<ToolSet>;

  // ── Optional post-result hooks ──────────────────────────────
  toClientOutput?: (output: TOutput) => unknown;
  /**
   * 工具压缩钩子。把一次工具调用的 input+output 压成更小的形态,或声明跳过。用 `compacted({ output })` 表示已压缩、
   * `skipCompaction` 表示这次不压(见 tool-compact-helpers);不要返回裸 `undefined`。
   * 同步 / 异步皆可——需要 LLM 的工具返回 Promise、用 `params.llm`,纯结构化的工具保持同步、只碰 `params.output`。
   */
  compact?: (params: ToolCompactParams<z.infer<TInput>, TOutput>) => Promise<ToolCompactedResult> | ToolCompactedResult;
  /**
   * HITL 归一化钩子。把一次**已完成**的人机交互(ask_user_question / confirm)渲染成一句 user-facing 文本 ——
   * 压缩重建时,该工具的 tool-call/result 对被**无条件**替换成一条 **role=user** 文本:它本就是用户提供的决定,
   * 不是一次工具操作,用 user 文本承载才有权威、无 tool 残渣、无恢复损失(脚手架答完即死,决定已在文本里)。
   * 返回 null = 不归一化(输出缺失 / 未答)。与 `compact` 互斥:声明 `normalize` 的工具不再需要 `compact`。
   */
  normalize?: (params: ToolNormalizeParams<z.infer<TInput>, TOutput>) => string | null;
}
