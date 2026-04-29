/**
 * Round 层（Cr）预压缩器（Round Precompact）
 *
 * **生产者侧**，与 step-compactor 的 Phase 5 Cr（消费者侧 — applyCrCandidates /
 * activateMoreCrCandidates）配对：本模块在 onFinish 为单轮 Un+An 预生成 RoundSummary
 * 落盘到 DB 的 MessageCompaction，下一轮 prepareInitialMessages 把它包装为 CrCandidate
 * 进 step-compactor 闭包；运行时按预算压力反应式激活。
 *
 * 命名对应（三个 tier 的 producer）：
 *   - Ct → tool-precompact.ts（onToolCallFinish 触发）
 *   - Cr → round-precompact.ts（onFinish 触发）
 *   - Cs 无独立 producer，由 step-compactor lazy 触发
 *
 * 公开 API：
 *   generateRoundSummary  — 为单轮 Un+An 生成 RoundSummary（每次 onFinish 调用）
 *   formatRoundSummary    — 将 RoundSummary 格式化为文本
 */

import { getToolName, isToolUIPart, type ModelMessage } from "ai";
import { z } from "zod";

import type { CompactContext, CompactHint, ZapvolMessage } from "@zapvol/common";

import { ROUND_COMPACTION_PROMPT } from "../prompts/round-compaction-prompt";
import { toolRegistry, type ToolCompactor } from "../tools";
import { ROUND_TOOL_OUTPUT_CHARS } from "./config";
import { offloadToSandbox } from "./offload";
import type { CompactionDeps, ConversationRound, MessageCompaction, RoundSummary } from "./types";
import {
  countTokens,
  formatSections,
  sanitizeFileParts,
  stringifyValue,
  toModelMessages,
  tryStructuredWithFallback,
} from "./utils";

// ============================================================================
// 公开 API
// ============================================================================

/**
 * 为单轮 Un+An 生成 RoundSummary。
 *
 * 每次 onFinish 调用，结果存入 assistant message 的 DB compaction 列。
 * originalTokens / summaryTokens 从压缩 LLM 的 usage 精确获取。
 *
 * 流程：先在 UIMessage parts 层压缩工具数据 → 转 ModelMessage → 落盘 + 送 LLM
 *
 * @param deps  压缩依赖
 * @param round 完整的一轮对话（user + assistant）
 * @returns MessageCompaction 数据，LLM 调用失败时返回 null
 */
export async function generateRoundSummary(
  deps: CompactionDeps,
  round: ConversationRound,
): Promise<MessageCompaction | null> {
  const log = deps.logger.child({ module: "round-precompact" });
  const { message: compacted, tokenReduction } = await compactToolParts(round.assistant, deps);

  const [offloadPath, result] = await Promise.all([
    offloadRound(deps, round),
    summarizeRound(deps, round.user, compacted),
  ]);

  if (!result) {
    log.warn("compaction.round_precompact_failed", { taskId: deps.taskId, assistantId: round.assistant.id });
    return null;
  }

  log.info("compaction.round_precompact_generated", {
    taskId: deps.taskId,
    assistantId: round.assistant.id,
    originalTokens: result.inputTokens + tokenReduction,
    summaryTokens: result.outputTokens,
    compressionRatio: ((result.outputTokens / (result.inputTokens + tokenReduction)) * 100).toFixed(1) + "%",
    offloaded: !!offloadPath,
    toolTokenReduction: tokenReduction,
  });

  return {
    roundSummary: result.summary,
    offloadPath: offloadPath ?? undefined,
    originalTokens: result.inputTokens + tokenReduction,
    summaryTokens: result.outputTokens,
  };
}

/**
 * 将 RoundSummary 格式化为文本。
 *
 * @param summary     结构化摘要
 * @param offloadPath 原始消息的落盘路径（可选，供模型 read_file 回溯）
 */
export function formatRoundSummary(summary: RoundSummary, offloadPath?: string): string {
  const header = offloadPath
    ? `[Compressed — full history: ${offloadPath}. Use read_file to retrieve if needed.]`
    : "[Compressed]";

  return formatSections(
    header,
    [
      { title: "Results", items: summary.results },
      { title: "Files", items: summary.fileChanges.map((f) => `\`${f.path}\`: ${f.description}`) },
      { title: "Facts", items: summary.facts },
      { title: "Key Decisions", items: summary.keyDecisions },
    ],
    "[End of compressed round]",
  );
}

// ============================================================================
// 工具压缩（UIMessage parts 层）
// ============================================================================

/**
 * 在 UIMessage parts 层压缩 assistant 消息中的工具数据。
 *
 * 直接操作 ZapvolMessage.parts，compactor 拿到的是原始 input/output，
 * 无需处理 ToolResultOutput wrapper，避免格式问题。
 *
 * - 使用 CompactHint.level = "summary"（摘要场景，可更激进地压缩）
 * - 最后一个工具调用保留完整（通常承载最终结论）
 * - 没有定义 compact 的工具保持原样
 */
interface CompactToolPartsResult {
  message: ZapvolMessage;
  /** 压缩前后的估算 token 差值（≥ 0） */
  tokenReduction: number;
}

async function compactToolParts(assistant: ZapvolMessage, deps: CompactionDeps): Promise<CompactToolPartsResult> {
  if (assistant.role !== "assistant" || !Array.isArray(assistant.parts)) {
    return { message: assistant, tokenReduction: 0 };
  }

  const compactors = toolRegistry.getCompactors();
  const hint: CompactHint = { budget: ROUND_TOOL_OUTPUT_CHARS, level: "summary" };
  const ctx: CompactContext = {
    createModel: deps.createModel,
    compactionModelId: deps.compactionModelId,
    compactionFallbackModelId: deps.compactionFallbackModelId,
    logger: deps.logger,
  };

  // 收集所有有输出的工具 part 索引
  const toolIndices: number[] = [];
  for (let i = 0; i < assistant.parts.length; i++) {
    const part = assistant.parts[i];
    if (isToolUIPart(part) && part.state === "output-available") {
      toolIndices.push(i);
    }
  }

  if (toolIndices.length === 0) return { message: assistant, tokenReduction: 0 };

  // 最后一个工具 part 保留完整（通常承载最终结论）
  const lastToolIdx = toolIndices[toolIndices.length - 1];
  const candidates = toolIndices.slice(0, -1);
  const candidateSet = new Set(candidates);

  // 并行调用所有候选的 compact 钩子——LLM compactor 单次可达秒级，串行会堆 N × 延迟
  const compactResults = await Promise.all(
    candidates.map(async (idx) => {
      const part = assistant.parts[idx];
      if (!isToolUIPart(part) || part.state !== "output-available") return null;

      const toolName = getToolName(part);
      const compactor: ToolCompactor | undefined = compactors[toolName];
      if (!compactor) return null;

      const input = (part.input ?? {}) as Record<string, unknown>;
      const output = (part.output ?? {}) as Record<string, unknown>;

      // 小数据不压缩——源数据不比摘要目标长度大 ~20% 就没压缩空间
      const rawSize = stringifyValue(input).length + stringifyValue(output).length;
      if (rawSize < ROUND_TOOL_OUTPUT_CHARS * 1.2) return null;

      return compactor(input, output, hint, ctx);
    }),
  );

  const resultByIdx = new Map<number, (typeof compactResults)[number]>();
  candidates.forEach((idx, i) => resultByIdx.set(idx, compactResults[i]));

  let changed = false;
  let tokenReduction = 0;
  const newParts = assistant.parts.map((part, idx) => {
    if (idx === lastToolIdx) return part;
    if (!candidateSet.has(idx)) return part;
    if (!isToolUIPart(part) || part.state !== "output-available") return part;

    const compactResult = resultByIdx.get(idx);
    if (!compactResult) return part;

    const input = (part.input ?? {}) as Record<string, unknown>;
    const output = (part.output ?? {}) as Record<string, unknown>;

    changed = true;

    const beforeTokens = countTokens({ input, output });
    const newInput = compactResult.input ?? input;
    const newOutput = compactResult.output ?? output;
    const afterTokens = countTokens({ input: newInput, output: newOutput });
    tokenReduction += Math.max(0, beforeTokens - afterTokens);

    return {
      ...part,
      ...(compactResult.input && { input: compactResult.input }),
      ...(compactResult.output && { output: compactResult.output }),
    };
  });

  return changed
    ? { message: { ...assistant, parts: newParts } as ZapvolMessage, tokenReduction }
    : { message: assistant, tokenReduction: 0 };
}

// ============================================================================
// 组合操作
// ============================================================================

/** 将完整 round（user + assistant）转为 ModelMessage 并落盘（供模型 read_file 回溯） */
async function offloadRound(deps: CompactionDeps, round: ConversationRound): Promise<string | null> {
  const model = await toModelMessages([sanitizeFileParts(round.user), round.assistant]);
  return offloadToSandbox(deps.storage, deps.taskId, round.assistant.id, model);
}

/** 将 user + 压缩后的 assistant 转为 ModelMessage 并调用压缩 LLM 提取摘要 */
async function summarizeRound(
  deps: CompactionDeps,
  user: ZapvolMessage,
  compactedAssistant: ZapvolMessage,
): Promise<SummaryResult | null> {
  return extractSummary(deps, await toModelMessages([sanitizeFileParts(user), compactedAssistant]));
}

// ============================================================================
// LLM 调用
// ============================================================================

/** 压缩 LLM 的结构化输出 schemas */
const roundSummarySchema = z.object({
  results: z
    .array(z.string())
    .describe("Every meaningful outcome — what was accomplished, confirmed, fixed, or decided."),
  fileChanges: z
    .array(z.object({ path: z.string(), description: z.string() }))
    .describe("Every file created or modified."),
  facts: z.array(z.string()).describe("Constraints, errors, or non-obvious truths that must be remembered."),
  keyDecisions: z.array(z.string()).describe("Key decisions made and their rationale."),
}) satisfies z.ZodType<RoundSummary>;

/** 压缩 LLM 返回的结果 */
interface SummaryResult {
  summary: RoundSummary;
  inputTokens: number;
  outputTokens: number;
}

/** 调用压缩 LLM 从消息中提取结构化摘要。主模型失败时降级到 fallback，两个都失败返回 null。 */
async function extractSummary(deps: CompactionDeps, messages: ModelMessage[]): Promise<SummaryResult | null> {
  // 1. 过滤 reasoning/thinking blocks — 它们携带原模型的 signature，转发给压缩模型会校验失败
  // 2. Output.object() 不允许 assistant 消息作为最后一条（pre-fill），追加 user 消息
  const finalMessages: ModelMessage[] = [
    ...stripReasoningBlocks(messages),
    { role: "user" as const, content: "Now extract the structured summary from the round above." },
  ];

  const result = await tryStructuredWithFallback(deps, {
    system: ROUND_COMPACTION_PROMPT,
    prompt: finalMessages,
    schema: roundSummarySchema,
    logModule: "round-precompact",
    failureEvent: "compaction.extract_summary_model_failed",
  });
  if (!result) return null;

  return {
    summary: result.output,
    inputTokens: result.usage.inputTokens ?? 0,
    outputTokens: result.usage.outputTokens ?? 0,
  };
}

/**
 * 从 ModelMessage 数组中移除 reasoning/thinking blocks。
 *
 * 原模型生成的 reasoning block 携带 providerOptions.anthropic.signature，
 * 转发给不同模型（如压缩用的 Haiku）时签名校验会失败。
 * 同时也过滤掉空 content 的 assistant 消息（AI SDK 有时会生成）。
 */
function stripReasoningBlocks(messages: ModelMessage[]): ModelMessage[] {
  return messages
    .map((msg) => {
      if (msg.role !== "assistant" || !Array.isArray(msg.content)) return msg;
      const filtered = msg.content.filter(
        // eslint-disable-next-line @typescript-eslint/no-explicit-any -- ModelMessage content part 类型复杂，直接按 type 字段过滤
        (part: any) => part.type !== "reasoning",
      );
      if (filtered.length === 0) return null;
      return { ...msg, content: filtered };
    })
    .filter((msg): msg is ModelMessage => msg !== null);
}
