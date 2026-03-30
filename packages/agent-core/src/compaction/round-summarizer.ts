/**
 * 轮次摘要生成器（Round Summarizer）
 *
 * generateRoundSummary  — 为单轮 Un+An 生成 RoundSummary（每次 onFinish 调用）
 * generateGlobalSummary — 生成或增量更新 GlobalSummary（预留，由应用层决定调用时机）
 * formatRoundSummary    — 将 RoundSummary 格式化为文本
 */

import { convertToModelMessages, generateText, Output, type ModelMessage } from "ai";
import { z } from "zod";

import type { CompactHint } from "@zapvol/common";

import { ROUND_COMPACTION_PROMPT } from "../prompts/round-compaction-prompt";
import { getToolCompactors, type ToolCompactor } from "../tools";
import { ROUND_TOOL_OUTPUT_CHARS } from "./config";
import { offloadToSandbox } from "./offload";
import type { CompactionDeps, ConversationRound, GlobalSummary, MessageCompaction, RoundSummary } from "./types";
import { sanitizeFileParts, stringifyValue } from "./utils";

// ============================================================================
// 公开 API
// ============================================================================

/**
 * 为单轮 Un+An 生成 RoundSummary。
 *
 * 每次 onFinish 调用，结果存入 assistant message 的 DB compaction 列。
 * originalTokens / summaryTokens 从压缩 LLM 的 usage 精确获取。
 *
 * @param deps  压缩依赖
 * @param round 完整的一轮对话（user + assistant）
 * @returns MessageCompaction 数据，LLM 调用失败时返回 null
 */
export async function generateRoundSummary(
  deps: CompactionDeps,
  round: ConversationRound,
): Promise<MessageCompaction | null> {
  const { userModel, assistantModel } = await convertRound(round);

  // 落盘原始 assistant 消息（供模型 read_file 回溯）
  const offloadPath = await offloadToSandbox(deps.storage, deps.taskId, round.assistant.id, assistantModel);

  // 截断工具数据后发给压缩 LLM
  const result = await callCompactionLLM(deps, [userModel, ...truncateForLLM(assistantModel)]);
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

  // 逐轮转换 + 截断
  for (const round of rounds) {
    const { userModel, assistantModel } = await convertRound(round);
    llmMessages.push(userModel, ...truncateForLLM(assistantModel));
  }

  const result = await callCompactionLLM(deps, llmMessages);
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
// 消息转换
// ============================================================================

/** 将一轮对话转为 ModelMessage（共享逻辑，generateRoundSummary 和 generateGlobalSummary 复用） */
async function convertRound(
  round: ConversationRound,
): Promise<{ userModel: ModelMessage; assistantModel: ModelMessage[] }> {
  const userMessages = await convertToModelMessages([sanitizeFileParts(round.user)]);
  const assistantMessages = await convertToModelMessages([round.assistant], { ignoreIncompleteToolCalls: true });
  return { userModel: userMessages[0], assistantModel: assistantMessages };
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
interface CompactionLLMResult {
  summary: RoundSummary;
  inputTokens: number;
  outputTokens: number;
}

/** 调用压缩 LLM，主模型失败时降级到 fallback。两个都失败返回 null。 */
async function callCompactionLLM(deps: CompactionDeps, messages: ModelMessage[]): Promise<CompactionLLMResult | null> {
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

// ============================================================================
// 预处理（发送给压缩 LLM 前的截断）
// ============================================================================

/**
 * 通过工具的 compact 钩子压缩工具数据，减少发给压缩 LLM 的输入量。
 *
 * 使用 CompactHint.level = "summary"（摘要场景，可更激进地压缩）。
 * 最后一个 tool-result 保留完整（通常承载最终结论）。
 * 没有定义 compact 的工具保持原样。
 */
function truncateForLLM(messages: ModelMessage[]): ModelMessage[] {
  const compactors = getToolCompactors();
  const hint: CompactHint = { budget: ROUND_TOOL_OUTPUT_CHARS, level: "summary" };

  // 建立 toolCallId → toolName 映射（tool-call 有 toolName，tool-result 没有）
  const toolCallNames = new Map<string, string>();
  for (const message of messages) {
    if (!Array.isArray(message.content)) continue;
    for (const part of message.content as Array<Record<string, unknown>>) {
      if (part.type === "tool-call" && typeof part.toolCallId === "string" && typeof part.toolName === "string") {
        toolCallNames.set(part.toolCallId, part.toolName);
      }
    }
  }

  // 建立 toolCallId → input 映射（compact 需要 input 参数）
  const toolCallInputs = new Map<string, Record<string, unknown>>();
  for (const message of messages) {
    if (!Array.isArray(message.content)) continue;
    for (const part of message.content as Array<Record<string, unknown>>) {
      if (part.type === "tool-call" && typeof part.toolCallId === "string" && part.input) {
        toolCallInputs.set(part.toolCallId, part.input as Record<string, unknown>);
      }
    }
  }

  const lastToolResult = findLastToolResultPos(messages);

  return messages.map((message, msgIdx) => {
    if (!Array.isArray(message.content)) return message;

    let changed = false;
    const parts = message.content as Array<Record<string, unknown>>;
    const newContent = parts.map((part, partIdx) => {
      if (part.type !== "tool-result" || typeof part.toolCallId !== "string") return part;

      // 最后一个 tool-result 保留完整
      const isLast = lastToolResult && msgIdx === lastToolResult[0] && partIdx === lastToolResult[1];
      if (isLast) return part;

      const toolName = toolCallNames.get(part.toolCallId);
      if (!toolName) return part;

      const compactor: ToolCompactor | undefined = compactors[toolName];
      if (!compactor) return part;

      const input = toolCallInputs.get(part.toolCallId) ?? {};
      const output = (
        part.output != null ? (typeof part.output === "object" ? part.output : { _raw: part.output }) : {}
      ) as Record<string, unknown>;
      const compactResult = compactor(input, output, hint);
      if (!compactResult) return part;

      changed = true;

      // compact 返回的 input 应用到对应的 tool-call（通过后续遍历处理）
      // compact 返回的 output 直接替换 tool-result.output
      if (compactResult.output) {
        return { ...part, output: stringifyValue(compactResult.output) };
      }
      return part;
    });

    // 应用 compact 返回的 input 到 tool-call parts
    const finalContent = newContent.map((part) => {
      if (part.type !== "tool-call" || typeof part.toolCallId !== "string") return part;

      const toolName = toolCallNames.get(part.toolCallId);
      if (!toolName) return part;

      const compactor: ToolCompactor | undefined = compactors[toolName];
      if (!compactor) return part;

      const input = (part.input ?? {}) as Record<string, unknown>;
      const output = {}; // tool-call 没有 output，传空
      const compactResult = compactor(input, output, hint);
      if (!compactResult?.input) return part;

      changed = true;
      return { ...part, input: compactResult.input };
    });

    return changed ? ({ ...message, content: finalContent } as ModelMessage) : message;
  });
}

/** 找到最后一个 tool-result 的 [messageIndex, partIndex] */
function findLastToolResultPos(messages: ModelMessage[]): [number, number] | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    const content = messages[i].content;
    if (!Array.isArray(content)) continue;
    const parts = content as Array<{ type: string }>;
    for (let j = parts.length - 1; j >= 0; j--) {
      if (parts[j].type === "tool-result") return [i, j];
    }
  }
  return null;
}
