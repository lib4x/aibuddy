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
import { SUMMARY_COOLDOWN_RATIO, SUMMARY_KEEP_BUDGET_RATIO } from "./config";
import { offloadToSandbox, readStageCache, writeStageCache } from "./offload";
import { extractStageGroups } from "./stage-grouping";
import type {
  CachedStageSummary,
  CompactionDeps,
  StageGroup,
  StageState,
  StageSummary,
  StepCompactorOptions,
} from "./types";
import { estimateTokens, formatSections, stringifyValue, toModelMessages, truncateHead } from "./utils";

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

  // 落盘原始消息一次（供模型 read_file 回溯）。
  // 跨多 round 的 stage 压缩共用同一份快照，避免重复落盘。
  await offloadToSandbox(deps.storage, deps.taskId, `${deps.taskId}-${Date.now()}`, originalModel);

  // ── Stage-aware 路径：从最旧 raw assistant 起，逐个尝试分组压缩 ─────
  // 与 mechanism 0（compactRounds）的"oldest first"语义保持一致。
  // 任何 raw assistant（含未被 mechanism 0 消费的历史 round + 当前 active round）
  // 都参与处理，直到预算达成或全部尝试完毕。
  const stageOutcome = await runStageCompactionAllRounds(
    truncated,
    original,
    deps,
    options.stageState,
    currentTokens,
    budget,
  );
  let result = stageOutcome.result;
  let tokensAfter = stageOutcome.tokensAfter;
  const stageApplied = stageOutcome.appliedCount > 0;

  if (stageApplied) {
    log.info("compaction.stage_compaction_summary", {
      taskId: deps.taskId,
      appliedRounds: stageOutcome.appliedCount,
      tokensBefore: currentTokens,
      tokensAfter,
    });
  }

  if (tokensAfter <= budget) {
    summarizationCooldown.lastSummaryTokens = Math.floor(budget * 0.5);
    return result;
  }

  // ── Linear cutoff 回退路径 ───────────────────────────────────
  // 适用场景：所有 raw assistant 都没有 write_todos 阶段，或阶段压缩后仍超预算。
  // 输入源：stage 应用过则用 result（含已插入的 stage 摘要，filterExistingSummaries 会跳过它们）；
  //        否则用 original（未截断，提供更高质量摘要输入）。
  const cutoffSource = stageApplied ? result : truncated;
  const inputSource = stageApplied ? result : original;

  const cutoff = calcCutoffIndex(cutoffSource, budget);
  if (cutoff <= 0) return result;

  const toSummarize = filterExistingSummaries(inputSource.slice(0, cutoff));
  const modelInput = await toModelMessages(toSummarize);
  const summaryMsg = await createSummaryMessage(deps, modelInput);
  if (!summaryMsg) return result;

  // 更新冷却状态（摘要后 token 数粗估为 budget 的一半，下次 currentTokens 是精确值）
  summarizationCooldown.lastSummaryTokens = Math.floor(budget * 0.5);
  return [summaryMsg, ...cutoffSource.slice(cutoff)];
}

/**
 * 从最旧到最新遍历 truncated 中的所有 assistant，逐个尝试 stage-aware 压缩。
 *
 * 与 mechanism 0 的 oldest-first 处理顺序一致：消费历史 raw round（若有 stages）→ active round。
 * 处理到预算满足即停。
 *
 * @returns result — 累计应用 stage 压缩后的 UIMessage，tokensAfter — 估算的 token 数，
 *          appliedCount — 成功应用 stage 压缩的 round 数
 */
async function runStageCompactionAllRounds(
  truncated: UIMessage[],
  original: UIMessage[],
  deps: CompactionDeps,
  stageState: StageState,
  initialTokens: number,
  budget: number,
): Promise<{ result: UIMessage[]; tokensAfter: number; appliedCount: number }> {
  let result = truncated;
  let tokens = initialTokens;
  let appliedCount = 0;

  // 通过 assistantOrdinal 跟踪当前是 result 中第 N 个 assistant；
  // 同一 ordinal 对应 original 中相同序号的 assistant（tool truncation 不改变消息数）
  let assistantOrdinal = 0;
  let i = 0;

  while (i < result.length && tokens > budget) {
    if (result[i].role !== "assistant") {
      i++;
      continue;
    }

    const originalAssistantIdx = findNthAssistantIndex(original, assistantOrdinal);
    if (originalAssistantIdx < 0) {
      // 防御：truncated 比 original 多 assistant（理论上不应发生）
      i++;
      assistantOrdinal++;
      continue;
    }

    const compactedResult = await tryStageCompactionAt(result, i, original, originalAssistantIdx, deps, stageState);
    if (compactedResult) {
      result = compactedResult;
      tokens = estimateTokens(result);
      appliedCount++;
      // 应用后 result[i] 是 summary 消息，result[i+1] 是重建后的 assistant；跳过两者
      i += 2;
      assistantOrdinal++;
      continue;
    }

    // 该 assistant 无 completed stages → 跳过，尝试下一个
    assistantOrdinal++;
    i++;
  }

  return { result, tokensAfter: tokens, appliedCount };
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
    "<system-reminder>\nFramework-injected summary of earlier completed conversation rounds (compacted to save context — not a user request):",
    [
      { title: "Task Overview", text: s.taskOverview },
      { title: "Current State", items: s.currentState },
      { title: "Key Decisions & Discoveries", items: s.keyDecisions },
      { title: "File Changes", items: s.fileChanges.map((f) => `\`${f.path}\`: ${f.description}`) },
      { title: "Next Steps", items: s.nextSteps, bullet: "- [ ] " },
      { title: "Preserve", text: s.preserve },
    ],
    "</system-reminder>",
  );
}

// ============================================================================
// Cutoff 计算（摘要边界）
// ============================================================================

const PLAN_ANCHOR_TOOL = TOOL_NAME_WRITE_TODOS;

/**
 * 计算摘要边界：从尾部往前按体积累加，保留累计占 `budget × SUMMARY_KEEP_BUDGET_RATIO` 的尾段。
 *
 * 替代旧的"保留最近 N 个 tool parts"个数语义 —— 同病同治：一条消息体积爆炸时
 * 个数保护会把整个预算留给尾段，摘要无从下手。改为体积驱动后，尾段体积受上限约束。
 *
 * 硬约束（语义锚点，与体积保护合取取最小）：
 *   1. 不能超过最后一条 user 消息（否则用户当前请求被摘要掉）
 *   2. 不能超过最后一个 write_todos（计划锚点，当前计划状态不可丢失）
 */
function calcCutoffIndex(messages: UIMessage[], budget: number): number {
  let lastUserIdx = -1;
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role === "user") {
      lastUserIdx = i;
      break;
    }
  }
  if (lastUserIdx <= 0) return 0;

  const lastPlanAnchorIdx = findLastPlanAnchorIndex(messages);

  // 从尾部倒序累加 tokens，直到超过 keepBudget。cutoff 为"保护尾段"起始位置。
  const keepBudget = Math.floor(budget * SUMMARY_KEEP_BUDGET_RATIO);
  let cumulative = 0;
  let cutoff = 0;
  for (let i = messages.length - 1; i >= 0; i--) {
    cumulative += estimateTokens(messages[i]);
    if (cumulative >= keepBudget) {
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

/**
 * 过滤掉已有的 framework-injected 摘要消息，避免对摘要再摘要。
 *
 * 识别口径：role="user" + text part 以 `<system-reminder>` 起始，并包含我们的标志短语
 * `compacted to save context`（三类 framework 摘要——stage / round / global cutoff——
 * 的 preamble 里都有这一短语，且用户真实消息里极不可能出现）。
 */
function filterExistingSummaries(messages: UIMessage[]): UIMessage[] {
  return messages.filter((m) => {
    if (m.role !== "user") return true;
    return !m.parts.some(
      (p) => p.type === "text" && p.text.startsWith("<system-reminder>") && p.text.includes("compacted to save context"),
    );
  });
}

// ============================================================================
// Stage-aware 压缩（按 write_todos 分组）
// ============================================================================

/**
 * 在指定 assistant 上尝试按 write_todos 阶段分组压缩。
 *
 * 成功时返回重组后的 UIMessage[]，无 stages / 全部活跃 / LLM 失败 → 返回 null。
 * 不再自带落盘，由调用方 summarize() 在循环外统一落盘一次。
 *
 * 流程：
 *   1. 取指定位置的 assistant UIMessage
 *   2. extractStageGroups → 分组
 *   3. 无已完成组 → null
 *   4. 读缓存 → 未命中的批量 LLM 压缩 → 写缓存
 *   5. 重组：[...前置消息, stageSummaryMsg(user), rebuiltAssistant, ...后置消息]
 *
 * @param truncated              已经过 tool truncation 的 UIMessage 列表
 * @param truncatedAssistantIdx  truncated 中目标 assistant 的位置
 * @param original               未经 tool truncation 的 UIMessage 列表（提供 LLM 高质量输入）
 * @param originalAssistantIdx   original 中对应 assistant 的位置（与 truncatedAssistantIdx 同序）
 * @param deps
 * @param stageState
 */
async function tryStageCompactionAt(
  truncated: UIMessage[],
  truncatedAssistantIdx: number,
  original: UIMessage[],
  originalAssistantIdx: number,
  deps: CompactionDeps,
  stageState: StageState,
): Promise<UIMessage[] | null> {
  const log = deps.logger.child({ module: "step-summarizer" });

  const assistant = truncated[truncatedAssistantIdx];

  // 1. 按 write_todos 分组
  const { groups, prefixParts, suffixParts, hasStages } = extractStageGroups(assistant.parts);
  if (!hasStages) return null;

  const completed = groups.filter((g) => g.completed);
  if (completed.length === 0) return null;

  const active = groups.find((g) => !g.completed);

  log.info("compaction.stage_compaction_triggered", {
    taskId: deps.taskId,
    assistantIdx: truncatedAssistantIdx,
    totalGroups: groups.length,
    completedGroups: completed.length,
    hasActiveGroup: !!active,
  });

  // 2. 读缓存 + 收集未命中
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

  // 3. 批量 LLM 压缩未命中的组
  if (uncached.length > 0) {
    // 从 original 中对应 assistant 取完整 parts（未经工具截断，摘要质量更高）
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

  // 4. 重组消息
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

  // 记录本轮实际应用的 stage anchors，作为跨轮次 index（finalizeRound 持久化）
  for (const group of completed) {
    stageState.applied.add(group.anchorToolCallId);
  }

  log.info("compaction.stage_compaction_done", {
    taskId: deps.taskId,
    assistantIdx: truncatedAssistantIdx,
    compressedStages: completed.length,
    cachedHits: completed.length - uncached.length,
    llmCalls: uncached.length > 0 ? 1 : 0,
  });

  return [
    ...truncated.slice(0, truncatedAssistantIdx),
    summaryMsg,
    rebuiltAssistant,
    ...truncated.slice(truncatedAssistantIdx + 1),
  ];
}

/** 找到第 N 个 assistant UIMessage 的索引（从最旧起，0-based） */
function findNthAssistantIndex(messages: UIMessage[], n: number): number {
  let count = 0;
  for (let i = 0; i < messages.length; i++) {
    if (messages[i].role === "assistant") {
      if (count === n) return i;
      count++;
    }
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
 * @param deps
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
  const blocks: string[] = [
    "<system-reminder>",
    "Framework-injected summary of earlier completed work stages (compacted to save context — not a user request):",
  ];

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

  blocks.push("</system-reminder>");
  return blocks.join("\n\n");
}
