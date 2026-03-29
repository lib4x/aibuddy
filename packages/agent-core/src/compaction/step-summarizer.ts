/**
 * 步骤内 LLM 对话摘要（Step Summarizer）
 *
 * 当工具截断不足以将上下文压到预算内时，调用 LLM 生成续写摘要。
 * 将旧消息压缩为一条结构化摘要 + 保留最近的消息。
 * 冷却机制防止频繁调用。
 */

import { convertToModelMessages, generateId, generateText, Output, type ModelMessage, type UIMessage } from "ai";
import { z } from "zod";

import { STEP_COMPACTION_PROMPT } from "../prompts/step-compaction-prompt";
import { SUMMARY_COOLDOWN_RATIO, SUMMARY_KEEP_RECENT } from "./config";
import { offloadToSandbox } from "./offload";
import { isToolPart } from "./tool-truncation";
import type { CompactionDeps, StepCompactorOptions } from "./types";

// ============================================================================
// 公开 API
// ============================================================================

/**
 * 调用 LLM 生成续写摘要。
 *
 * @param truncated     工具截断后的 UIMessage（摘要的输入 + 保留部分）
 * @param original      截断前的 UIMessage（给 LLM 生成摘要用，完整工具数据提高质量）
 * @param originalModel 原始 ModelMessage（落盘备份）
 * @param options       step compactor 配置
 * @param currentTokens 当前 token 数（经过机制零 + 机制一后的值）
 * @param budget        预算（contextWindow × 0.8）
 * @returns 摘要后的 UIMessage[]，冷却中或 LLM 失败时返回 truncated 原样
 */
export async function summarize(
  truncated: UIMessage[],
  original: UIMessage[],
  originalModel: ModelMessage[],
  options: StepCompactorOptions,
  currentTokens: number,
  budget: number,
): Promise<UIMessage[]> {
  const { summarizationCooldown, deps } = options;

  // 冷却检查：上次摘要后 token 增长不足（< budget × 10%）则跳过
  if (summarizationCooldown.lastSummaryTokens > 0) {
    const growth = currentTokens - summarizationCooldown.lastSummaryTokens;
    if (growth < budget * SUMMARY_COOLDOWN_RATIO) return truncated;
  }

  // 计算摘要边界
  const cutoff = calcCutoffIndex(truncated);
  if (cutoff <= 0) return truncated;

  // 落盘原始消息（供模型 read_file 回溯）
  await offloadToSandbox(deps.storage, deps.taskId, `${deps.taskId}-${Date.now()}`, originalModel);

  // 用截断前的完整数据给 LLM（提高摘要质量），过滤掉已有的摘要消息
  const toSummarize = filterExistingSummaries(original.slice(0, cutoff));
  const modelInput = await convertToModelMessages(toSummarize, { ignoreIncompleteToolCalls: true });
  const summaryMsg = await createSummaryMessage(deps, modelInput);
  if (!summaryMsg) return truncated;

  // 更新冷却状态（摘要后 token 数粗估为 budget 的一半，下次 currentTokens 是精确值）
  summarizationCooldown.lastSummaryTokens = Math.floor(budget * 0.5);
  return [summaryMsg, ...truncated.slice(cutoff)];
}

// ============================================================================
// LLM 摘要生成
// ============================================================================

const stepSummarySchema = z.object({
  taskOverview: z.string().describe("The user's core request and success criteria. ≤3 sentences."),
  currentState: z.array(z.string()).describe("Completed items. Past-tense verb bullets."),
  keyDecisions: z.array(z.string()).describe("Technical constraints, architectural choices with rationale."),
  fileChanges: z
    .array(z.object({ path: z.string(), description: z.string() }))
    .describe("Every file created or modified."),
  nextSteps: z.array(z.string()).describe("Remaining actions in priority order."),
  preserve: z.string().optional().describe("User preferences, commitments that must be honored."),
});

type StepSummaryOutput = z.infer<typeof stepSummarySchema>;

/** 调用压缩 LLM 生成摘要，主模型失败时降级到 fallback */
async function createSummaryMessage(deps: CompactionDeps, messages: ModelMessage[]): Promise<UIMessage | null> {
  const models = [deps.compactionModelId, deps.compactionFallbackModelId].filter(Boolean) as string[];

  for (const modelId of models) {
    try {
      const result = await generateText({
        model: deps.createModel(modelId),
        system: STEP_COMPACTION_PROMPT,
        messages,
        output: Output.object({ schema: stepSummarySchema }),
      });
      return {
        id: generateId(),
        role: "user",
        parts: [{ type: "text", text: formatStepSummary(result.output) }],
      };
    } catch {
      // 当前模型失败，尝试下一个
    }
  }
  return null;
}

/** 将结构化摘要序列化为文本 */
function formatStepSummary(s: StepSummaryOutput): string {
  const lines: string[] = ["[Context summary of previous completed conversation rounds]", ""];
  lines.push("## Task Overview", s.taskOverview, "");
  if (s.currentState.length > 0) lines.push("## Current State", ...s.currentState.map((l) => `- ${l}`), "");
  if (s.keyDecisions.length > 0)
    lines.push("## Key Decisions & Discoveries", ...s.keyDecisions.map((l) => `- ${l}`), "");
  if (s.fileChanges.length > 0)
    lines.push("## File Changes", ...s.fileChanges.map((f) => `- \`${f.path}\`: ${f.description}`), "");
  if (s.nextSteps.length > 0) lines.push("## Next Steps", ...s.nextSteps.map((l) => `- [ ] ${l}`), "");
  if (s.preserve) lines.push("## Preserve", s.preserve, "");
  lines.push("[End of summary — earlier details have been compacted to save context space]");
  return lines.join("\n");
}

// ============================================================================
// Cutoff 计算（摘要边界）
// ============================================================================

const PLAN_ANCHOR_TOOL = "write_todos";

/**
 * 计算摘要边界：从尾部往前数，保留至少 SUMMARY_KEEP_RECENT 个 tool parts。
 *
 * 硬约束：
 *   1. 不能超过最后一条 user 消息（否则用户当前请求被摘要掉）
 *   2. 不能超过最后一个 write_todos（计划锚点，当前计划状态不可丢失）
 */
function calcCutoffIndex(messages: UIMessage[]): number {
  let lastUserIdx = -1;
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role === "user") {
      lastUserIdx = i;
      break;
    }
  }
  if (lastUserIdx <= 0) return 0;

  const lastPlanAnchorIdx = findLastPlanAnchorIndex(messages);

  let toolPartsFromEnd = 0;
  let cutoff = 0;
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role === "assistant") {
      toolPartsFromEnd += messages[i].parts.filter((p) => isToolPart(p)).length;
    }
    if (toolPartsFromEnd >= SUMMARY_KEEP_RECENT) {
      cutoff = i;
      break;
    }
  }

  let maxCutoff = lastUserIdx;
  if (lastPlanAnchorIdx > 0) maxCutoff = Math.min(maxCutoff, lastPlanAnchorIdx);
  return Math.min(cutoff, maxCutoff);
}

/** 找到最后一个 write_todos 工具调用所在的消息索引 */
function findLastPlanAnchorIndex(messages: UIMessage[]): number {
  for (let i = messages.length - 1; i >= 0; i--) {
    const msg = messages[i];
    if (msg.role !== "assistant") continue;
    if (msg.parts.some((p) => "toolName" in p && (p as { toolName: string }).toolName === PLAN_ANCHOR_TOOL)) return i;
  }
  return -1;
}

/** 过滤掉已有的摘要消息，避免对摘要再摘要 */
function filterExistingSummaries(messages: UIMessage[]): UIMessage[] {
  return messages.filter((m) => {
    if (m.role !== "user") return true;
    return !m.parts.some((p) => p.type === "text" && p.text.startsWith("[Context summary of previous"));
  });
}
