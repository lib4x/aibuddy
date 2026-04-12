/**
 * 步骤内 LLM 对话摘要（Step Summarizer）
 *
 * 当工具截断不足以将上下文压到预算内时，调用 LLM 生成续写摘要。
 *
 * 两条路径：
 *   1. Stage-aware 路径（新）：检测 write_todos 分组 → 已完成阶段各自压缩 → 活跃阶段保留 raw
 *   2. Linear cutoff 路径（回退）：无 write_todos 时，按消息级 cutoff 做整体摘要
 *
 * 冷却机制防止频繁调用。
 */

import { generateId, getToolName, isToolUIPart, type ModelMessage, type UIMessage } from "ai";
import { z } from "zod";

import { TOOL_NAME_WRITE_TODOS } from "@zapvol/common";

import { aiGenerateStructured } from "../ai";
import { STAGE_COMPACTION_PROMPT } from "../prompts/stage-compaction-prompt";
import { STEP_COMPACTION_PROMPT } from "../prompts/step-compaction-prompt";
import { SUMMARY_COOLDOWN_RATIO, SUMMARY_KEEP_RECENT } from "./config";
import { offloadToSandbox, readStageCache, writeStageCache } from "./offload";
import { extractStageGroups } from "./stage-grouping";
import type { CachedStageSummary, CompactionDeps, StageGroup, StageSummary, StepCompactorOptions } from "./types";
import { formatSections, stringifyValue, toModelMessages, truncateHead } from "./utils";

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
  const log = deps.logger.child({ module: "step-summarizer" });

  // 冷却检查：上次摘要后 token 增长不足（< budget × 10%）则跳过
  if (summarizationCooldown.lastSummaryTokens > 0) {
    const growth = currentTokens - summarizationCooldown.lastSummaryTokens;
    if (growth < budget * SUMMARY_COOLDOWN_RATIO) {
      log.debug("compaction.summarize_cooldown", {
        taskId: deps.taskId,
        growth,
        threshold: budget * SUMMARY_COOLDOWN_RATIO,
      });
      return truncated;
    }
  }

  // ── Stage-aware 路径：按 write_todos 分组压缩 ─────────────────
  const stageResult = await tryStageCompaction(truncated, original, originalModel, deps);
  if (stageResult) {
    summarizationCooldown.lastSummaryTokens = Math.floor(budget * 0.5);
    return stageResult;
  }

  // ── Linear cutoff 路径（回退）──────────────────────────────────
  const cutoff = calcCutoffIndex(truncated);
  if (cutoff <= 0) return truncated;

  // 落盘原始消息（供模型 read_file 回溯）
  await offloadToSandbox(deps.storage, deps.taskId, `${deps.taskId}-${Date.now()}`, originalModel);

  // 用截断前的完整数据给 LLM（提高摘要质量），过滤掉已有的摘要消息
  const toSummarize = filterExistingSummaries(original.slice(0, cutoff));
  const modelInput = await toModelMessages(toSummarize);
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
  const log = deps.logger.child({ module: "step-summarizer" });
  const models = [deps.compactionModelId, deps.compactionFallbackModelId].filter(Boolean) as string[];

  for (const modelId of models) {
    try {
      const { output, usage } = await aiGenerateStructured({
        model: deps.createModel(modelId),
        system: STEP_COMPACTION_PROMPT,
        prompt: messages,
        schema: stepSummarySchema,
      });
      if (!output) continue;
      log.info("compaction.step_summary_generated", {
        taskId: deps.taskId,
        modelId,
        inputTokens: usage.inputTokens,
        outputTokens: usage.outputTokens,
      });
      return {
        id: generateId(),
        role: "user",
        parts: [{ type: "text", text: formatStepSummary(output) }],
      };
    } catch (error) {
      log.warn("compaction.step_summary_model_failed", { taskId: deps.taskId, modelId, error });
    }
  }
  return null;
}

/** 将结构化摘要序列化为文本 */
function formatStepSummary(s: StepSummaryOutput): string {
  return formatSections(
    "[Context summary of previous completed conversation rounds]",
    [
      { title: "Task Overview", text: s.taskOverview },
      { title: "Current State", items: s.currentState },
      { title: "Key Decisions & Discoveries", items: s.keyDecisions },
      { title: "File Changes", items: s.fileChanges.map((f) => `\`${f.path}\`: ${f.description}`) },
      { title: "Next Steps", items: s.nextSteps, bullet: "- [ ] " },
      { title: "Preserve", text: s.preserve },
    ],
    "[End of summary — earlier details have been compacted to save context space]",
  );
}

// ============================================================================
// Cutoff 计算（摘要边界）
// ============================================================================

const PLAN_ANCHOR_TOOL = TOOL_NAME_WRITE_TODOS;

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
      toolPartsFromEnd += messages[i].parts.filter((p) => isToolUIPart(p)).length;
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
    return !m.parts.some(
      (p) =>
        p.type === "text" &&
        (p.text.startsWith("[Context summary of previous") || p.text.startsWith("[Context summary of completed")),
    );
  });
}

// ============================================================================
// Stage-aware 压缩（按 write_todos 分组）
// ============================================================================

/**
 * 尝试按 write_todos 阶段分组压缩。
 *
 * 成功时返回重组后的 UIMessage[]，无法处理时返回 null 让调用方回退到 linear cutoff。
 *
 * 流程：
 *   1. 在 truncated 中找到 assistant UIMessage
 *   2. extractStageGroups → 分组
 *   3. 无已完成组 → null
 *   4. 读缓存 → 未命中的批量 LLM 压缩 → 写缓存
 *   5. 落盘原始消息
 *   6. 重组：[...前置消息, stageSummaryMsg(user), rebuiltAssistant, ...后置消息]
 */
async function tryStageCompaction(
  truncated: UIMessage[],
  original: UIMessage[],
  originalModel: ModelMessage[],
  deps: CompactionDeps,
): Promise<UIMessage[] | null> {
  const log = deps.logger.child({ module: "step-summarizer" });

  // 1. 找到 assistant UIMessage
  const assistantIdx = findAssistantIndex(truncated);
  if (assistantIdx < 0) return null;

  const assistant = truncated[assistantIdx];

  // 2. 按 write_todos 分组
  const { groups, prefixParts, suffixParts, hasStages } = extractStageGroups(assistant.parts);
  if (!hasStages) return null;

  const completed = groups.filter((g) => g.completed);
  if (completed.length === 0) return null;

  const active = groups.find((g) => !g.completed);

  log.info("compaction.stage_compaction_triggered", {
    taskId: deps.taskId,
    totalGroups: groups.length,
    completedGroups: completed.length,
    hasActiveGroup: !!active,
  });

  // 3. 读缓存 + 收集未命中
  const cached = new Map<string, CachedStageSummary>();
  const uncached: StageGroup[] = [];

  await Promise.all(
    completed.map(async (group) => {
      const hit = await readStageCache(deps, group.anchorToolCallId);
      if (hit) {
        cached.set(group.anchorToolCallId, hit);
      } else {
        uncached.push(group);
      }
    }),
  );

  // 4. 批量 LLM 压缩未命中的组
  if (uncached.length > 0) {
    // 从 original 中取对应 assistant 的完整 parts（未经工具截断，摘要质量更高）
    const originalAssistantIdx = findAssistantIndex(original);
    const originalPartsMap =
      originalAssistantIdx >= 0 ? resolveOriginalGroupParts(uncached, original[originalAssistantIdx].parts) : undefined;

    const summaries = await batchSummarizeStages(deps, uncached, originalPartsMap);
    if (!summaries) return null; // LLM 失败 → 回退

    for (let i = 0; i < uncached.length; i++) {
      const group = uncached[i];
      const result: CachedStageSummary = {
        ...summaries[i],
        displayTodoId: group.displayTodo.id,
        todoContent: group.displayTodo.content,
      };
      cached.set(group.anchorToolCallId, result);
      void writeStageCache(deps, group.anchorToolCallId, result);
    }
  }

  // 5. 落盘原始消息
  await offloadToSandbox(deps.storage, deps.taskId, `${deps.taskId}-${Date.now()}`, originalModel);

  // 6. 重组消息
  const summaryText = formatStageSummaries(completed.map((g) => cached.get(g.anchorToolCallId)!));

  const summaryMsg: UIMessage = {
    id: generateId(),
    role: "user",
    parts: [{ type: "text", text: summaryText }],
  };

  // 重建 assistant：prefixParts + suffixParts + 活跃组 parts
  const activeParts = active ? active.parts : [];
  const rebuiltAssistant: UIMessage = {
    ...assistant,
    parts: [...prefixParts, ...suffixParts, ...activeParts],
  };

  log.info("compaction.stage_compaction_done", {
    taskId: deps.taskId,
    compressedStages: completed.length,
    cachedHits: completed.length - uncached.length,
    llmCalls: uncached.length > 0 ? 1 : 0,
  });

  return [...truncated.slice(0, assistantIdx), summaryMsg, rebuiltAssistant, ...truncated.slice(assistantIdx + 1)];
}

/** 找到第一个 assistant UIMessage 的索引 */
function findAssistantIndex(messages: UIMessage[]): number {
  for (let i = 0; i < messages.length; i++) {
    if (messages[i].role === "assistant") return i;
  }
  return -1;
}

// ============================================================================
// Stage 批量 LLM 摘要
// ============================================================================

const stageSummaryItemSchema = z.object({
  stageGoal: z.string().describe("What the agent accomplished. ≤1 sentence, past tense."),
  results: z.array(z.string()).describe("Completed outcomes. Past-tense verb bullets."),
  fileChanges: z
    .array(z.object({ path: z.string(), description: z.string() }))
    .describe("Every file created or modified."),
  keyDecisions: z.array(z.string()).describe("Technical choices and rationale."),
});

const stageBatchSummarySchema = z.object({
  stages: z.array(stageSummaryItemSchema),
});

/**
 * 批量调用压缩 LLM 为多个已完成阶段生成摘要。
 *
 * 将所有未缓存的已完成组打包为一次 LLM 调用，schema 输出为 stages 数组。
 * 使用 original（未截断）的 parts 提高摘要质量。
 *
 * @param groups             待压缩的已完成阶段组
 * @param originalPartsMap   anchorToolCallId → original parts 的映射（未经工具截断，可选）
 * @returns StageSummary[] | null（LLM 失败或长度不匹配时返回 null）
 */
async function batchSummarizeStages(
  deps: CompactionDeps,
  groups: StageGroup[],
  originalPartsMap?: Map<string, UIMessage["parts"]>,
): Promise<StageSummary[] | null> {
  const log = deps.logger.child({ module: "step-summarizer" });

  // 构建每个阶段的内容块
  const stageBlocks = groups.map((group, idx) => {
    // 优先使用 original parts（未截断）提高质量
    const partsToSerialize = originalPartsMap?.get(group.anchorToolCallId) ?? group.parts;

    const partsText = partsToSerialize
      .map((p) => {
        if (p.type === "text") return (p as { text: string }).text;
        if (isToolUIPart(p)) {
          const toolName = getToolName(p);
          const input = "input" in p ? truncateHead(stringifyValue(p.input), 500, "") : "";
          const output = "output" in p ? truncateHead(stringifyValue(p.output), 1000, "") : "";
          return `[Tool: ${toolName}]\nInput: ${input}\nOutput: ${output}`;
        }
        return "";
      })
      .filter(Boolean)
      .join("\n\n");

    return `--- Stage ${idx + 1}: "${group.displayTodo.content}" ---\n\n${partsText}`;
  });

  const batchPrompt = stageBlocks.join("\n\n");
  const models = [deps.compactionModelId, deps.compactionFallbackModelId].filter(Boolean) as string[];

  for (const modelId of models) {
    try {
      const { output, usage } = await aiGenerateStructured({
        model: deps.createModel(modelId),
        system: STAGE_COMPACTION_PROMPT,
        prompt: batchPrompt,
        schema: stageBatchSummarySchema,
      });

      if (output && output.stages.length === groups.length) {
        log.info("compaction.stage_batch_generated", {
          taskId: deps.taskId,
          modelId,
          stageCount: groups.length,
          inputTokens: usage.inputTokens,
          outputTokens: usage.outputTokens,
        });
        return output.stages;
      }

      log.warn("compaction.stage_batch_length_mismatch", {
        taskId: deps.taskId,
        modelId,
        expected: groups.length,
        got: output?.stages.length ?? 0,
      });
    } catch (error) {
      log.warn("compaction.stage_batch_model_failed", { taskId: deps.taskId, modelId, error });
    }
  }

  return null;
}

/**
 * 从 original parts 中提取对应阶段的完整 parts。
 *
 * original 和 truncated 的 write_todos 边界相同（工具截断不改变 write_todos），
 * 直接对 original 运行 extractStageGroups，通过 anchorToolCallId 匹配对应组。
 *
 * 这比手动 backward search 更安全——同一组内可能有多个 write_todos（同一 displayTodo
 * 但不同 toolCallId），手动查找容易误判边界。
 */
function resolveOriginalGroupParts(
  groups: StageGroup[],
  originalParts: UIMessage["parts"],
): Map<string, UIMessage["parts"]> {
  const result = new Map<string, UIMessage["parts"]>();
  const { groups: originalGroups } = extractStageGroups(originalParts);

  for (const group of groups) {
    const match = originalGroups.find((og) => og.anchorToolCallId === group.anchorToolCallId);
    if (match) {
      result.set(group.anchorToolCallId, match.parts);
    }
  }

  return result;
}

// ============================================================================
// Stage 摘要文本格式化
// ============================================================================

/**
 * 将已完成阶段的摘要格式化为文本。
 */
function formatStageSummaries(summaries: CachedStageSummary[]): string {
  const blocks: string[] = ["[Context summary of completed work stages — earlier details compacted to save context]"];

  for (let i = 0; i < summaries.length; i++) {
    const s = summaries[i];
    blocks.push(
      formatSections(`### Stage ${i + 1}: ${s.todoContent}`, [
        { title: "Goal", text: s.stageGoal },
        { title: "Results", items: s.results },
        { title: "File Changes", items: s.fileChanges.map((f) => `\`${f.path}\`: ${f.description}`) },
        { title: "Key Decisions", items: s.keyDecisions },
      ]),
    );
  }

  blocks.push("[End of stage summaries]");
  return blocks.join("\n\n");
}
