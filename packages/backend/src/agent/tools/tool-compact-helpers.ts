/**
 * Tool Compact Hook Helpers
 *
 * 给 `ServerToolConfig.compact` 钩子用的共享原语。Per-tool 差异（schemas、抽取目标、
 * fallback 结构）保留在各 `*.compact.ts` 里，本模块只承担两件基础设施：
 *   1. `llmCompactOutput` —— 调压缩 LLM 做结构化输出，dual-model fallback
 *   2. `buildCompactSystemPrompt` —— 统一调性的 system prompt 骨架
 *
 * 被 `compaction/tool-compact.ts` 间接触发——它调各 tool 的 compact 钩子，钩子内部
 * 再调这两个原语。本文件**不**由 compaction 模块直接引用，属于工具侧实现细节。
 */

import type { ZodType } from "zod";

import { aiGenerateStructured } from "../ai";
import type { CompactContext, CompactHint } from "./types";

// ============================================================================
// 原语 1：LLM 结构化压缩（dual-model fallback）
// ============================================================================

export interface LlmCompactParams<T> {
  ctx: CompactContext;
  schema: ZodType<T>;
  systemPrompt: string;
  /** 已经拼好的 user message 内容（input + output 格式化文本） */
  userContent: string;
}

/**
 * 调压缩 LLM 生成结构化输出，primary 失败降级到 fallback。
 * 两个模型都失败返回 null——调用方必须据此降级到纯结构化压缩。
 *
 * 参照 turn-precompact.ts:extractSummary 的双模型 try 模式。
 */
export async function llmCompactOutput<T>(params: LlmCompactParams<T>): Promise<T | null> {
  const { ctx, schema, systemPrompt, userContent } = params;
  const log = ctx.logger;

  const models = [ctx.compactionModelId, ctx.compactionFallbackModelId].filter(
    (m): m is string => typeof m === "string" && m.length > 0,
  );

  for (const modelId of models) {
    try {
      const { output } = await aiGenerateStructured({
        model: ctx.createModel(modelId),
        system: systemPrompt,
        prompt: userContent,
        schema,
        abortSignal: ctx.abortSignal,
      });
      if (output) return output;
    } catch (error) {
      log.warn("compact.llm_model_failed", { modelId, error });
    }
  }

  return null;
}

// ============================================================================
// 原语 2：公共 system prompt 骨架
// ============================================================================

export interface BuildCompactSystemPromptParams {
  /** 一句话说明这次是在压缩什么工具的输出（填到 scaffold 第一段）。 */
  toolPurpose: string;
  /**
   * Per-tool 的抽取目标——描述"应该从这份 input+output 里拎出什么、按什么字段组织"。
   * 会被嵌入 scaffold 的 "What to extract" 段落。
   */
  extractionGoal: string;
  /** 压缩等级：truncate（runtime，窄预算）/ summary（turn 末，宽预算）。 */
  level: CompactHint["level"];
}

/**
 * 给各工具 compact 拼一份统一调性的 system prompt。
 *
 * 核心约束复述给 LLM（为什么重要）：
 *   - 目标受众是 AI agent 的历史上下文，不是人类读者
 *   - 优先保留精确标识符/行号/路径，不做 prose 化
 *   - 允许丢叙事、保标识——agent 需要时走 offload 重读
 */
export function buildCompactSystemPrompt(params: BuildCompactSystemPromptParams): string {
  const targetChars = params.level === "summary" ? 2000 : 1000;

  return [
    `You are compressing a tool call result for an AI agent's historical context.`,
    ``,
    `Task: ${params.toolPurpose}`,
    ``,
    `Context:`,
    `  - This tool was called earlier in the agent's work; it has since moved on.`,
    `  - The raw input and output are being moved to offline storage, reachable via a file path.`,
    `  - Your compressed output replaces the raw data in the agent's visible history.`,
    `  - The agent can still re-read precise parts from offload if needed.`,
    ``,
    `Rules:`,
    `  - Report only what's verifiably in the input/output. Do NOT speculate about intent.`,
    `  - Do NOT paraphrase code / config / content as prose — preserve identifiers, paths, numbers.`,
    `  - Prefer anchors (line numbers, file paths, exact names) over narrative descriptions.`,
    `  - If the content is structured (code, JSON, match list), extract structure. If it's prose, summarize tightly.`,
    ``,
    `What to extract:`,
    params.extractionGoal,
    ``,
    `Target length: ~${targetChars} characters total across all fields.`,
  ].join("\n");
}
