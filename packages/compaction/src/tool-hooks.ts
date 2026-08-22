/**
 * Tool ↔ compaction contract — the neutral seam both subsystems depend on, so neither
 * has to import the other's implementation (breaks the old `tools` ⇄ `compaction` cycle).
 *
 * - `tools/` authors these hooks on each `ServerToolConfig` and registers them; the
 *   `toolRegistry` structurally satisfies {@link ToolHookProvider}.
 * - `compaction/` consumes the hooks purely through {@link ToolHookProvider} (injected via
 *   `CompactionDeps`) — it depends on this contract, never on `tools/` directly.
 *
 * These types used to live in `tools/types.ts` + `tools/tool-registry.ts`; they moved here
 * because they are a boundary owned by neither side. `tools` re-exports them for back-compat.
 */

import type { z } from "zod";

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

/** A tool's registered `compact` hook. */
export type ToolCompactFn = (p: ToolCompactParams) => Promise<ToolCompactedResult> | ToolCompactedResult;

/** A tool's registered `normalize` hook (HITL interaction → one user-facing line). */
export type ToolNormalizeFn = (p: ToolNormalizeParams) => string | null;

/**
 * The tool-hook lookup compaction needs — a narrow interface, NOT the concrete `toolRegistry`.
 * The registry satisfies it structurally; the composition root injects it via `CompactionDeps`,
 * so compaction depends on this contract instead of importing the tool subsystem.
 */
export interface ToolHookProvider {
  /** toolName → its `compact` hook, for every registered tool that declares one. */
  getCompactors(): Record<string, ToolCompactFn>;
  /** toolName → its `normalize` hook, for every registered tool that declares one. */
  getNormalizers(): Record<string, ToolNormalizeFn>;
}
