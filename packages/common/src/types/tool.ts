/**
 * 工具类型定义
 */

import type {
  ChatAddToolApproveResponseFunction,
  ChatAddToolOutputFunction,
  DynamicToolUIPart,
  LanguageModel,
  ToolUIPart,
} from "ai";
import type { z } from "zod";

import type { ToolName } from "../ai/constants";
import type { ZapvolMessage } from "./ai";
import type { SandboxCapabilityKey } from "./sandbox";

/**
 * 工具展示模式
 */
export type ToolDisplayMode = "inline" | "hitl" | "panel" | "modal";

/**
 * Tool Part 类型 — ToolUIPart 和 DynamicToolUIPart 的联合
 *
 * 共享字段: toolCallId, state, input, output
 */
export type ZapvolToolPart = ToolUIPart | DynamicToolUIPart;

/**
 * 工具组件 Props
 */
export interface ToolComponentProps<TOutput = unknown> {
  part: ZapvolToolPart & { output?: TOutput };
  addToolOutput?: ChatAddToolOutputFunction<ZapvolMessage>;
  addToolApprovalResponse?: ChatAddToolApproveResponseFunction;
}

export interface ToolInlineComponentProps {
  part: ZapvolToolPart;
  isSelected?: boolean;
  addToolOutput?: ToolComponentProps["addToolOutput"];
  addToolApprovalResponse?: ToolComponentProps["addToolApprovalResponse"];
}

/**
 * 辅助类型：从 Zod schemas 推断输入类型
 */
export type InferInput<T extends z.ZodType> = z.infer<T>;

// ============================================================
// 工具定义类型
// ============================================================

export interface BaseToolConfig<TInput extends z.ZodTypeAny> {
  name: ToolName;
  inputSchema: TInput;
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
 * 最小 Logger 结构，供 CompactContext 使用。
 * @zapvol/backend 的 Logger 结构上天然满足，避免 common 依赖 backend。
 */
export interface CompactContextLogger {
  debug(event: string, data?: Record<string, unknown>): void;
  warn(event: string, data?: Record<string, unknown>): void;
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

export interface ServerToolConfig<TInput extends z.ZodTypeAny = z.ZodTypeAny, TOutput = unknown> {
  name: string;
  inputSchema?: TInput;
  requiredCapabilities?: SandboxCapabilityKey[];
  prompt: (context: any) => Promise<string>;
  createTools: (context: any) => Promise<Record<string, unknown>>;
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

export interface ToolEntry {
  mid: string;
  index: number;
  part: ZapvolToolPart;
}
