/**
 * Tool execution-side types — backend-only contracts that close over `ZapvolContext`.
 *
 * These types live in backend (not common) because they reference runtime-bound
 * capabilities (sandbox, browser bridge, stream writer) that are not portable to
 * the client. Common keeps the schema-side `BaseToolConfig` and the React-side
 * UI prop types; backend keeps the execution + compaction surface.
 */

import type { LanguageModel } from "ai";
import type { z } from "zod";

import type { SandboxCapabilityKey } from "@zapvol/common";

import type { ZapvolContext } from "../context";

// ============================================================
// Compaction hook context
// ============================================================

/**
 * Minimal Logger shape for CompactContext. `@zapvol/backend`'s Logger structurally
 * satisfies it — kept narrow so the compaction layer doesn't need the full Logger
 * surface area.
 */
export interface CompactContextLogger {
  debug(event: string, data?: Record<string, unknown>): void;
  warn(event: string, data?: Record<string, unknown>): void;
}

export interface CompactHint {
  /** 压缩目标 token 数。当前所有 compactor 不读此字段（只读 level），但语义上是 tokens。 */
  budget: number;
  level: "summary" | "truncate";
}

export interface CompactResult {
  input?: Record<string, unknown>;
  output?: Record<string, unknown>;
  /** 压缩节省的 token 数（可选）。若提供则直接使用，否则按压缩前后字符差 / 4 估算。 */
  tokenReduction?: number;
}

/**
 * compact 钩子的上下文 —— 由压缩层(tool-compact / round-precompact)从 CompactionDeps 拼装后传入。
 *
 * 允许 compactor 调用 LLM（createModel + compactionModelId + 可选 fallback）或落日志。
 * 工具可选择忽略 ctx，做纯结构化压缩（向后兼容）。
 */
export interface CompactContext {
  createModel: (modelId: string) => LanguageModel;
  compactionModelId: string;
  compactionFallbackModelId?: string;
  logger: CompactContextLogger;
}

// ============================================================
// ServerToolConfig — execution contract for a tool (group)
// ============================================================

export interface ServerToolConfig<TInput extends z.ZodTypeAny = z.ZodTypeAny, TOutput = unknown> {
  // ── Identity & registration ─────────────────────────────────
  name: string;
  /** 单工具配置才需要；工具组在 createTools() 里给每个 tool({ inputSchema }) 各自声明。 */
  inputSchema?: TInput;
  requiredCapabilities?: SandboxCapabilityKey[];

  // ── Per-round exposure (called every agent round) ───────────
  prompt: (context: ZapvolContext) => Promise<string>;
  createTools: (context: ZapvolContext) => Promise<Record<string, unknown>>;

  // ── Optional post-result hooks ──────────────────────────────
  toClientOutput?: (output: TOutput) => unknown;
  /**
   * 工具压缩钩子。
   *
   * 同步返回 CompactResult 或 Promise 返回皆可——需要 LLM 的工具返回 Promise，
   * 纯结构化的工具保持同步。返回 undefined 表示"此次不压缩"（零降级）。
   *
   * ctx 在 async 场景下使用（LLM 调用），同步场景可忽略。
   */
  compact?: (
    toolName: string,
    input: z.infer<TInput>,
    output: TOutput,
    hint: CompactHint,
    ctx: CompactContext,
  ) => Promise<CompactResult | undefined> | CompactResult | undefined;
  /**
   * 资源去重(Tier C1)钩子 —— 声明这次 tool call 操作的资源标识。
   *
   * 同 round 内对同一 resourceKey 的多次调用,旧 raw 被新的覆盖,旧 entry 替换为
   * `SUPERSEDED_TOOL_OUTPUT` 占位。**信息零损失**(旧版本已被新版本完全替代),
   * 节省比远高于 LLM 压缩。
   *
   * - 返回 string  → 参与去重(同 key 旧 entry 全 placeholder 化)
   * - 返回 null    → 不参与(默认行为,跳过 C1)
   *
   * 工具组(一个 config 多个 tool,如 filesystem)按 `toolName` 分发即可:
   * `(toolName, input) => toolName === "read_file" ? \`file:${input.path}\` : null`。
   *
   * 适合的工具:read_file / ls / glob —— 同 input 后调结果覆盖前调。
   * 不适合:write_file / edit_file(有副作用)、grep / web_search(查询语义重要,
   *        结果不可幂等)、HITL 工具(每次都是新交互)、subagent(每次任务不同)。
   *
   * key 设计要点:必须包含**所有影响输出的字段**。read_file 带 offset/limit 时
   * `file:${path}:${offset}-${limit}` 才正确 —— 不同范围不是同一份内容。
   */
  resourceKey?: (toolName: string, input: z.infer<TInput>) => string | null;
}
