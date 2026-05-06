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
 * compact 钩子的上下文——由压缩层（tiers/tool / round-precompact）从 CompactionDeps 拼装后传入。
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
}
