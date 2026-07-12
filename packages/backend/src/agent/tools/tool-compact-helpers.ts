/**
 * Tool Compact Hook Helpers
 *
 * 给 `ServerToolConfig.compact` 钩子用的共享原语。Per-tool 差异(schemas、抽取目标、fallback 结构)保留在各
 * `*.compact.ts` 里。
 *
 * 「调压缩 LLM 做结构化输出」这个能力**不在这里** —— 它是注入到 compact 钩子入参里的 `ToolCompactLlm`(由压缩层
 * `makeCompactLlm` 绑定模型配置 + signal)。本模块只留一件基础设施:统一调性的 system prompt 骨架。
 */

import type { ToolCompactedResult } from "./types";

// ============================================================================
// ToolCompactedResult 构造器 —— 显式判别式,取代旧的 `undefined`=跳过 sentinel
// ============================================================================

/** 构造一个「已压缩」结果。`kind` 默认 `"trim"`(确定性截断);LLM 摘要传 `kind: "llm"`。 */
export function compacted(r: {
  input?: Record<string, unknown>;
  output?: Record<string, unknown>;
  kind?: "trim" | "llm";
}): ToolCompactedResult {
  return { ...r, kind: r.kind ?? "trim" };
}

/**
 * 「这次不压」—— 工具没有(或不想给)削减形态。压缩层不动它、也不回落 drop;预算真扛不住时由 fold(summary)连它
 * 一起收。用于本就该原样保留的工具(如 `complete` 交付),或输出小到不值得压的工具。
 */
export const skipCompaction: ToolCompactedResult = { kind: "skip" };

/**
 * 「这次输出可弃」—— 工具**显式**声明本次产物可被丢弃。压缩层换成索引卡(工具名 + 入参 gist + 产物尺寸 +
 * `view_tool_call(id)` 恢复指针)并 offload 裸 I/O。用于产物大、过后基本不再需要正文的工具。drop 只由工具主动选,
 * 预算紧张时由 reduce 最老优先套用(与 trim/llm 同路);压缩层从不擅自 drop 未声明的工具。
 */
export const dropCompaction: ToolCompactedResult = { kind: "drop" };

// ============================================================================
// 公共 system prompt 骨架
// ============================================================================

/** 压缩后目标字符数(工具压缩恒为 truncate 档;宽预算的 turn 末 summary 走另一套 rolling 机制,不经此)。 */
const TARGET_CHARS = 1000;

export interface BuildCompactSystemPromptParams {
  /** 一句话说明这次是在压缩什么工具的输出（填到 scaffold 第一段）。 */
  toolPurpose: string;
  /**
   * Per-tool 的抽取目标——描述"应该从这份 input+output 里拎出什么、按什么字段组织"。
   * 会被嵌入 scaffold 的 "What to extract" 段落。
   */
  extractionGoal: string;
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
    `Target length: ~${TARGET_CHARS} characters total across all fields.`,
  ].join("\n");
}
