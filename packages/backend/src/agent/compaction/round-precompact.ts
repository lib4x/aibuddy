/**
 * Round 层（Cr）预压缩器 —— 生产侧。
 *
 * onFinish 为单轮 Un+An 预生成 RoundSummary 落到 MessageCompaction（DB），下一轮
 * prepareRoundMessages 包装为 RoundReplacement 进 step-compactor 闭包，运行时反应式激活。
 *
 * 与 step-compactor.applyRoundReplacements / activateMoreRoundReplacements（消费侧）配对。
 * Tier producer 对应：Ct → tool-precompact.ts；Cr → 本文件；Cs 无独立 producer（lazy）。
 */

import { isToolUIPart, type ModelMessage } from "ai";
import { z } from "zod";

import { ROUND_COMPACTION_INSTRUCTIONS } from "../prompts/round-compaction-instructions";
import { toolRegistry } from "../tools";
import type { CompactContext } from "../tools/types";
import { ROUND_TOOL_OUTPUT_TOKENS } from "./config";
import { offloadToSandbox } from "./offload";
import { planToolCompaction } from "./tool-compact";
import type { CompactionDeps, MessageCompaction, Round, RoundSummary } from "./types";
import { formatSections } from "./utils/format";
import { tryStructuredWithFallback } from "./utils/llm";
import { estimateTokens, sanitizeFileParts, toModelMessages } from "./utils/messages";

// ============================================================================
// 公开 API
// ============================================================================

/**
 * 为单轮 Un+An 生成 RoundSummary。onFinish 调用，写 assistant message 的 DB compaction 列。
 *
 * 流程：UIMessage parts 层压缩工具数据 → 转 ModelMessage → 落盘 + 送 LLM。
 * LLM 失败 → 返回 null。originalTokens / summaryTokens 从压缩 LLM 的 usage 精确获取。
 */
export async function generateRoundSummary(deps: CompactionDeps, round: Round): Promise<MessageCompaction | null> {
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

  // Audit: cr_round_summary production (fire-and-forget)
  deps.auditService?.recordProduction({
    taskId: deps.taskId,
    assistantId: round.assistant.id,
    productionType: "cr_round_summary",
    triggeredBy: "generateRoundSummary",
    rawDataRef: offloadPath ? { type: "sandbox", path: offloadPath } : null,
    rawSizeBytes: result.inputTokens + tokenReduction, // token approx; audit only
    compactedData: result.summary,
    compactedSizeBytes: result.outputTokens,
    metadata: {
      tokenReduction,
      offloadPath: offloadPath ?? null,
    },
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
 * 在 UIMessage parts 层压缩 assistant 中的工具数据。
 *
 * 直接操作 .parts（compactor 拿原始 input/output，避免 ToolResultOutput wrapper 格式问题）。
 * 使用 `level: "summary"`（更激进）；最后一个工具保留完整；无 compact 钩子的保持原样。
 */
interface CompactToolPartsResult {
  message: Round["assistant"];
  /** 压缩前后的估算 token 差值（≥ 0） */
  tokenReduction: number;
}

async function compactToolParts(assistant: Round["assistant"], deps: CompactionDeps): Promise<CompactToolPartsResult> {
  if (assistant.role !== "assistant" || !Array.isArray(assistant.parts)) {
    return { message: assistant, tokenReduction: 0 };
  }

  const compactors = toolRegistry.getCompactors();
  const ctx: CompactContext = {
    createModel: deps.createModel,
    compactionModelId: deps.compactionModelId,
    compactionFallbackModelId: deps.compactionFallbackModelId,
    logger: deps.logger,
  };

  const toolIndices: number[] = [];
  for (let i = 0; i < assistant.parts.length; i++) {
    const part = assistant.parts[i];
    if (isToolUIPart(part) && part.state === "output-available") {
      toolIndices.push(i);
    }
  }

  if (toolIndices.length === 0) return { message: assistant, tokenReduction: 0 };

  // 最后一个工具保留完整（通常承载最终结论）
  const lastToolIdx = toolIndices[toolIndices.length - 1];
  const candidates = toolIndices.slice(0, -1);
  const candidateSet = new Set(candidates);

  // 并行——LLM compactor 单次秒级，串行会堆 N × 延迟
  const compactResults = await Promise.all(
    candidates.map(async (idx) => {
      const part = assistant.parts[idx];
      if (!isToolUIPart(part)) return null;
      const plan = planToolCompaction(part, compactors, ROUND_TOOL_OUTPUT_TOKENS, "summary", deps.logger);
      if (!plan) return null;
      return plan.compactor(plan.input, plan.output, plan.hint, ctx);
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

    const beforeTokens = estimateTokens({ input, output });
    const newInput = compactResult.input ?? input;
    const newOutput = compactResult.output ?? output;
    const afterTokens = estimateTokens({ input: newInput, output: newOutput });
    tokenReduction += Math.max(0, beforeTokens - afterTokens);

    return {
      ...part,
      ...(compactResult.input && { input: compactResult.input }),
      ...(compactResult.output && { output: compactResult.output }),
    };
  });

  return changed
    ? { message: { ...assistant, parts: newParts } as Round["assistant"], tokenReduction }
    : { message: assistant, tokenReduction: 0 };
}

// ============================================================================
// 组合操作
// ============================================================================

/** 将完整 round（user + assistant）转为 ModelMessage 并落盘（供模型 read_file 回溯） */
async function offloadRound(deps: CompactionDeps, round: Round): Promise<string | null> {
  const model = await toModelMessages([sanitizeFileParts(round.user), round.assistant]);
  return offloadToSandbox(deps.storage, deps.taskId, round.assistant.id, model);
}

/** 将 user + 压缩后的 assistant 转为 ModelMessage 并调用压缩 LLM 提取摘要 */
async function summarizeRound(
  deps: CompactionDeps,
  user: Round["user"],
  compactedAssistant: Round["assistant"],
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
    system: ROUND_COMPACTION_INSTRUCTIONS,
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
