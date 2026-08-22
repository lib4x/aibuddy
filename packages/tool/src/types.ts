/**
 * Tool execution-side types — backend-only contracts that close over `RuntimeContext`.
 *
 * These types live in backend (not common) because they reference runtime-bound
 * capabilities (sandbox, stream writer) that are not portable to the client.
 * Common keeps the schema-side `BaseToolConfig` and the React-side UI prop types;
 * backend keeps the execution + compaction surface.
 */

import type { LanguageModel, ToolSet } from "ai";
import type { z } from "zod";

import type { ISandbox } from "@aibuddy/sandbox";
import type { ToolCompactionRepository } from "@aibuddy/compaction";
import type { ToolDiscoveryPool } from "./tool-discovery";
import type { ToolCompactedResult, ToolCompactParams, ToolNormalizeParams } from "@aibuddy/compaction";

/**
 * 工具**构造期**依赖 —— **capability-free 的引擎通用件**。与运行时状态分离:构造期只认 deps,运行时
 * (execute)从 `options.context` 拿 taskId / sandbox / todos…。
 *
 * 关键(依赖倒置):**不再罗列具体能力服务**(memoryService / knowledgeService / …)。每个 tool 用
 * `ServerToolConfig<…, TExtra>` 自报它需要的能力(见各 tool 文件),`instructions/createTools` 收到的是
 * `ToolBuildDeps & TExtra`。这样契约不依赖任何能力包 —— capability 才能各自拥有自己的 tool(真内聚)。
 * 完整注入袋(所有能力)由组装根按 `AgentToolServices`(见 `agent/types.ts`)拼好后经 runAgentLoop 注入。
 */
export interface ToolBuildDeps {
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
// Compaction hook —— 工具压缩钩子的契约(已移至中立的 ../tool-hooks,此处 re-export 兼容旧引用)
// ============================================================

// The tool ↔ compaction hook contract lives in `../tool-hooks` (owned by neither subsystem).
// Re-exported here so existing `from "./types"` imports keep resolving.
export type { ToolCompactedResult, ToolCompactLlm, ToolCompactParams, ToolNormalizeParams } from "@aibuddy/compaction";

// ============================================================
// ServerToolConfig — execution contract for a tool (group)
// ============================================================

export interface ServerToolConfig<TInput extends z.ZodTypeAny = z.ZodTypeAny, TOutput = unknown, TExtra = {}> {
  // ── Identity & registration ─────────────────────────────────
  name: string;
  /** 单工具配置才需要；工具组在 createTools() 里给每个 tool({ inputSchema }) 各自声明。 */
  inputSchema?: TInput;

  // ── Per-turn exposure (called every agent turn) ───────────
  // 收 `ToolBuildDeps`(引擎通用件)+ `TExtra`(本 tool 自报的能力,如 `{ memoryService? }`)。DIP:
  // 契约不知道具体能力;每个 tool 声明自己要什么,组装根注入。不收 context —— 运行时状态由 execute 拿。
  instructions: (deps: ToolBuildDeps & TExtra) => Promise<string>;
  createTools: (deps: ToolBuildDeps & TExtra) => Promise<ToolSet>;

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

/**
 * ServerToolConfig for a tool **group** (createTools returns several tools; no single
 * input/output schema at config level) that needs extra injected deps `TExtra` beyond the
 * capability-free `ToolBuildDeps`. E.g. `GroupToolConfig<{ memoryService?: MemoryService }>`.
 */
export type GroupToolConfig<TExtra> = ServerToolConfig<z.ZodTypeAny, unknown, TExtra>;
