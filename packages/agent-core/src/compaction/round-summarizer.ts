/**
 * 轮次摘要生成器（Round Summarizer）
 *
 * generateRoundSummary  — 为单轮 Un+An 生成 RoundSummary（每次 onFinish 调用）
 * generateGlobalSummary — 生成或增量更新 GlobalSummary（预留，由应用层决定调用时机）
 * formatRoundSummary    — 将 RoundSummary 格式化为文本
 */

import { convertToModelMessages, generateText, getToolName, isToolUIPart, Output, type ModelMessage } from "ai";
import { z } from "zod";

import type { CompactHint, ZapvolMessage } from "@zapvol/common";

import { ROUND_COMPACTION_PROMPT } from "../prompts/round-compaction-prompt";
import { getToolCompactors, type ToolCompactor } from "../tools";
import { ROUND_TOOL_OUTPUT_CHARS } from "./config";
import { offloadToSandbox } from "./offload";
import type { CompactionDeps, ConversationRound, GlobalSummary, MessageCompaction, RoundSummary } from "./types";
import { sanitizeFileParts } from "./utils";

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
  const compacted = compactToolParts(round.assistant);

  const [offloadPath, result] = await Promise.all([
    offloadRound(deps, round),
    summarizeRound(deps, round.user, compacted),
  ]);

  if (!result) return null;

  return {
    roundSummary: result.summary,
    offloadPath: offloadPath ?? undefined,
    originalTokens: result.inputTokens,
    summaryTokens: result.outputTokens,
  };
}

/**
 * 生成或增量更新全局摘要（GlobalSummary）。
 *
 * 预留接口 — 由应用层决定调用时机（如多个 RoundSummary 累积到需要合并时）。
 *
 * @param deps     压缩依赖
 * @param existing 已有的全局摘要（增量合并时传入）
 * @param rounds   需要合并的轮次列表
 * @returns 合并后的 GlobalSummary，LLM 调用失败时返回 existing
 */
export async function generateGlobalSummary(
  deps: CompactionDeps,
  existing: GlobalSummary | null,
  rounds: ConversationRound[],
): Promise<GlobalSummary | null> {
  if (rounds.length === 0) return existing;

  const llmMessages: ModelMessage[] = [];

  // 增量合并：将已有摘要作为上下文前缀
  if (existing) {
    llmMessages.push(
      {
        role: "user",
        content: `[Previous context summary — incorporate and update this with the new rounds below]\n\n${existing.content}`,
      },
      {
        role: "assistant",
        content:
          "Understood. I will merge the previous summary with the new rounds into a comprehensive updated summary.",
      },
    );
  }

  // 逐轮压缩 + 转换
  for (const round of rounds) {
    const compacted = compactToolParts(round.assistant);
    const model = await toModelMessages(round.user, compacted);
    llmMessages.push(...model);
  }

  const result = await extractSummary(deps, llmMessages);
  if (!result) return existing;

  const lastRound = rounds[rounds.length - 1];
  return {
    content: formatRoundSummary(result.summary),
    checkpointMessageId: lastRound.assistant.id,
    roundCount: (existing?.roundCount ?? 0) + rounds.length,
    tokens: result.outputTokens,
    updatedAt: Date.now(),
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
  const lines: string[] = [header];

  if (summary.results.length > 0) lines.push("", "**Results**", ...summary.results.map((l) => `- ${l}`));
  if (summary.fileChanges.length > 0)
    lines.push("", "**Files**", ...summary.fileChanges.map((f) => `- \`${f.path}\`: ${f.description}`));
  if (summary.facts.length > 0) lines.push("", "**Facts**", ...summary.facts.map((l) => `- ${l}`));
  if (summary.keyDecisions.length > 0)
    lines.push("", "**Key Decisions**", ...summary.keyDecisions.map((l) => `- ${l}`));

  return lines.join("\n");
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
function compactToolParts(assistant: ZapvolMessage): ZapvolMessage {
  if (assistant.role !== "assistant" || !Array.isArray(assistant.parts)) return assistant;

  const compactors = getToolCompactors();
  const hint: CompactHint = { budget: ROUND_TOOL_OUTPUT_CHARS, level: "summary" };

  // 收集所有有输出的工具 part 索引
  const toolIndices: number[] = [];
  for (let i = 0; i < assistant.parts.length; i++) {
    const part = assistant.parts[i];
    if (isToolUIPart(part) && part.state === "output-available") {
      toolIndices.push(i);
    }
  }

  if (toolIndices.length === 0) return assistant;

  // 最后一个工具 part 保留完整
  const lastToolIdx = toolIndices[toolIndices.length - 1];
  const candidates = toolIndices.slice(0, -1);

  let changed = false;
  const newParts = assistant.parts.map((part, idx) => {
    if (idx === lastToolIdx) return part;
    if (!candidates.includes(idx)) return part;
    if (!isToolUIPart(part) || part.state !== "output-available") return part;

    const toolName = getToolName(part);
    const compactor: ToolCompactor | undefined = compactors[toolName];
    if (!compactor) return part;

    const input = (part.input ?? {}) as Record<string, unknown>;
    const output = (part.output ?? {}) as Record<string, unknown>;
    const compactResult = compactor(input, output, hint);
    if (!compactResult) return part;

    changed = true;

    return {
      ...part,
      ...(compactResult.input && { input: compactResult.input }),
      ...(compactResult.output && { output: compactResult.output }),
    };
  });

  return changed ? ({ ...assistant, parts: newParts } as ZapvolMessage) : assistant;
}

// ============================================================================
// 组合操作
// ============================================================================

/** 将原始 assistant 转为 ModelMessage 并落盘（供模型 read_file 回溯） */
async function offloadRound(deps: CompactionDeps, round: ConversationRound): Promise<string | null> {
  const model = await convertToModelMessages([round.assistant], { ignoreIncompleteToolCalls: true });
  return offloadToSandbox(deps.storage, deps.taskId, round.assistant.id, model);
}

/** 将 user + 压缩后的 assistant 转为 ModelMessage 并调用压缩 LLM 提取摘要 */
async function summarizeRound(
  deps: CompactionDeps,
  user: ZapvolMessage,
  compactedAssistant: ZapvolMessage,
): Promise<SummaryResult | null> {
  return extractSummary(deps, await toModelMessages(user, compactedAssistant));
}

// ============================================================================
// 消息转换
// ============================================================================

/** 将一轮对话的 user + assistant ZapvolMessage 转为 ModelMessage[] */
async function toModelMessages(user: ZapvolMessage, assistant: ZapvolMessage): Promise<ModelMessage[]> {
  const userModel = await convertToModelMessages([sanitizeFileParts(user)]);
  const assistantModel = await convertToModelMessages([assistant], { ignoreIncompleteToolCalls: true });
  return [...userModel, ...assistantModel];
}

// ============================================================================
// LLM 调用
// ============================================================================

/** 压缩 LLM 的结构化输出 schema */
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
  const models = [deps.compactionModelId, deps.compactionFallbackModelId].filter(Boolean) as string[];

  for (const modelId of models) {
    try {
      const result = await generateText({
        model: deps.createModel(modelId),
        system: ROUND_COMPACTION_PROMPT,
        messages,
        output: Output.object({ schema: roundSummarySchema }),
      });
      if (result.output) {
        return {
          summary: result.output,
          inputTokens: result.usage?.inputTokens ?? 0,
          outputTokens: result.usage?.outputTokens ?? 0,
        };
      }
    } catch {
      // 当前模型失败，尝试下一个
    }
  }
  return null;
}
