/**
 * Tier Cs —— 段（stage）级 LLM 摘要。Ct 不够压时介入。
 *
 * Live 主流程（summarize）：Stage-aware 优先，超预算 → Linear cutoff 兜底。
 * Replay（跨步重放）：prepareStep 调用，byte-identical with live 保 prompt cache。
 *
 * 四个功能区块：
 *   § Stage-aware    runStageCompactionAllRounds · tryStageCompactionAt
 *                    summarizeStagesOrDrop · batchSummarizeStages
 *   § Linear cutoff  createSummaryMessage · calcCutoffIndex
 *                    filterExistingSummaries · makeDropLinearPlaceholder
 *   § Replay         applyStageRestorationAllRounds · applyStageRestorationSingleRound
 *   § Stage 分组     extractStageGroups · countEffectiveSegmentTokens
 *
 * 冷却机制（SUMMARY_COOLDOWN_RATIO）防短间隔重复摘要。
 */

import { generateId, getToolName, isToolUIPart, type ModelMessage, type UIMessage } from "ai";
import { z } from "zod";

import { TOOL_NAME_WRITE_TODOS } from "@zapvol/common";
import {
  getDisplayTodo,
  type TodoItem,
  type WriteTodosInput,
  type WriteTodosOutput,
} from "@zapvol/common/tools/write-todos.tool";

import { STAGE_COMPACTION_INSTRUCTIONS } from "../../prompts/stage-compaction-instructions";
import { STEP_COMPACTION_INSTRUCTIONS } from "../../prompts/step-compaction-instructions";
import { SEGMENT_MIN_TOKENS, SUMMARY_COOLDOWN_RATIO, SUMMARY_KEEP_BUDGET_RATIO, TOOL_TARGET_TOKENS } from "../config";
import { offloadToSandbox, readStageCache, writeStageCache } from "../offload";
import type {
  CachedStageSummary,
  CompactionDeps,
  StageCompaction,
  StageDisplayTodo,
  StageGroup,
  StageGroupingResult,
  StageSummary,
  StepCompactorState,
} from "../types";
import { formatSections, frameworkSummaryPreamble, isFrameworkSummaryText, wrapTaskReminder } from "../utils/format";
import { tryStructuredWithFallback } from "../utils/llm";
import { estimateTokens, toModelMessages } from "../utils/messages";
import { stringifyValue, truncateHead } from "../utils/text";

type UIParts = UIMessage["parts"];
type UIPart = UIParts[number];

// ============================================================================
// Live 压缩入口（summarize）
// ============================================================================

/**
 * 调用 LLM 生成续写摘要。冷却中或 LLM 失败 → 返回 compacted 原样。
 *
 * @param compacted     Ct 后的 UIMessage（保留部分）
 * @param original      Ct 前的 UIMessage（给 LLM 用，完整工具数据提高质量）
 * @param originalModel 原始 ModelMessage（落盘备份）
 * @param state
 * @param currentTokens
 * @param target
 */
export async function summarize(
  compacted: UIMessage[],
  original: UIMessage[],
  originalModel: ModelMessage[],
  state: StepCompactorState,
  currentTokens: number,
  target: number,
): Promise<UIMessage[]> {
  const { stageCompaction, deps } = state;
  const { cooldown } = stageCompaction;
  const log = deps.logger.child({ module: "tier-segment" });

  // 冷却检查：上次摘要后 token 增长不足（< target × COOLDOWN_RATIO）则跳过
  if (cooldown.lastSummaryTokens > 0) {
    const growth = currentTokens - cooldown.lastSummaryTokens;
    if (growth < target * SUMMARY_COOLDOWN_RATIO) {
      log.debug("compaction.summarize_cooldown", {
        taskId: deps.taskId,
        growth,
        threshold: target * SUMMARY_COOLDOWN_RATIO,
      });
      return compacted;
    }
  }

  // 落盘原始消息一次供 read_file 回溯；跨 round stage 压缩共用同一份；
  // 路径供 linear cutoff D1 placeholder 引用（LLM 失败时 agent 仍能取回）
  const offloadPath = await offloadToSandbox(deps.storage, deps.taskId, `${deps.taskId}-${Date.now()}`, originalModel);

  // ── Stage-aware: 最旧 raw assistant 起 oldest-first 尝试分组压缩
  const stageOutcome = await runStageCompactionAllRounds(
    compacted,
    original,
    deps,
    stageCompaction,
    state.toolCompaction.applied,
    currentTokens,
    target,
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

  if (tokensAfter <= target) {
    cooldown.lastSummaryTokens = Math.floor(target * 0.5);
    return result;
  }

  // ── Linear cutoff 回退（无 stage / stage 后仍超预算）
  // 输入源：stage 应用过用 result（filterExistingSummaries 跳过 stage 摘要）；否则 original（未截断）
  const cutoffSource = stageApplied ? result : compacted;
  const inputSource = stageApplied ? result : original;

  const cutoff = calcCutoffIndex(cutoffSource, target);
  if (cutoff <= 0) return result;

  const toSummarize = filterExistingSummaries(inputSource.slice(0, cutoff));
  const modelInput = await toModelMessages(toSummarize);
  const summaryMsg = await createSummaryMessage(deps, modelInput);

  // D1：LLM 失败 → 占位替代 [0..cutoff]，至少消除该区间体积避免后续 tier 提前 throw
  const finalSummary = summaryMsg ?? makeDropLinearPlaceholder(toSummarize.length, offloadPath);
  if (!summaryMsg) {
    log.warn("compaction.linear_cutoff_drop_placeholder", {
      taskId: deps.taskId,
      droppedMessageCount: toSummarize.length,
      offloadPath,
    });
  }

  // 更新冷却状态（摘要后 token 数粗估为 target 的一半，下次 currentTokens 是精确值）
  cooldown.lastSummaryTokens = Math.floor(target * 0.5);
  return [finalSummary, ...cutoffSource.slice(cutoff)];
}

// ============================================================================
// Live — Stage-aware 压缩
// ============================================================================

/** oldest-first 遍历所有 assistant 尝试 stage-aware 压缩，处理到预算满足即停。*/
async function runStageCompactionAllRounds(
  compacted: UIMessage[],
  original: UIMessage[],
  deps: CompactionDeps,
  stageCompaction: StageCompaction,
  ct: ReadonlySet<string>,
  initialTokens: number,
  target: number,
): Promise<{ result: UIMessage[]; tokensAfter: number; appliedCount: number }> {
  let result = compacted;
  let tokens = initialTokens;
  let appliedCount = 0;

  // assistantOrdinal 跟踪 result 中第 N 个 assistant；同 ordinal 对应 original 同序号
  // （Ct 不改变消息数）
  let assistantOrdinal = 0;
  let i = 0;

  while (i < result.length && tokens > target) {
    if (result[i].role !== "assistant") {
      i++;
      continue;
    }

    const originalAssistantIdx = findNthAssistantIndex(original, assistantOrdinal);
    if (originalAssistantIdx < 0) {
      // 防御：compacted assistant 多于 original（理论上不应发生）
      i++;
      assistantOrdinal++;
      continue;
    }

    const compactedResult = await tryStageCompactionAt(
      result,
      i,
      original,
      originalAssistantIdx,
      deps,
      stageCompaction,
      ct,
    );
    if (compactedResult) {
      result = compactedResult;
      tokens = estimateTokens(result);
      appliedCount++;
      // summary 内联到 assistant.parts，无独立 summaryMsg，跳 1
      i += 1;
      assistantOrdinal++;
      continue;
    }

    // 该 assistant 无 completed stages → 跳过，尝试下一个
    assistantOrdinal++;
    i++;
  }

  return { result, tokensAfter: tokens, appliedCount };
}

/** 在指定 assistant 上按 write_todos 阶段分组压缩。无 stages / 全部活跃 / 全部失败 → null。*/
async function tryStageCompactionAt(
  compacted: UIMessage[],
  compactedAssistantIdx: number,
  original: UIMessage[],
  originalAssistantIdx: number,
  deps: CompactionDeps,
  stageCompaction: StageCompaction,
  ct: ReadonlySet<string>,
): Promise<UIMessage[] | null> {
  const log = deps.logger.child({ module: "tier-segment" });

  const assistant = compacted[compactedAssistantIdx];

  const { groups, prefixParts, suffixParts, hasStages } = extractStageGroups(assistant.parts);
  if (!hasStages) return null;

  const completed = groups.filter((g) => g.completed);
  if (completed.length === 0) return null;

  // 用 effective tokens（已在 Ct 的 part 计 TOOL_TARGET_TOKENS 而非 raw），
  // 避免 raw 高估导致已被 Ct 压过的小 stage 误判达标
  const compactable = completed.filter((g) => countEffectiveSegmentTokens(g, ct) >= SEGMENT_MIN_TOKENS);
  if (compactable.length === 0) {
    log.debug("compaction.stage_compaction_skipped_below_min", {
      taskId: deps.taskId,
      assistantIdx: compactedAssistantIdx,
      completedCount: completed.length,
      threshold: SEGMENT_MIN_TOKENS,
    });
    return null;
  }

  const active = groups.find((g) => !g.completed);

  log.info("compaction.stage_compaction_triggered", {
    taskId: deps.taskId,
    assistantIdx: compactedAssistantIdx,
    totalGroups: groups.length,
    completedGroups: completed.length,
    compactableGroups: compactable.length,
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

  // 3. 批量 LLM 压缩未命中的**达标** stage（D-tier：失败转 drop placeholder）
  const compactableIds = new Set(compactable.map((g) => g.anchorToolCallId));
  const uncachedCompactable = uncached.filter((g) => compactableIds.has(g.anchorToolCallId));

  if (uncachedCompactable.length > 0) {
    // 从 original 取完整 parts（未截断，摘要质量更高）
    const originalPartsMap =
      originalAssistantIdx >= 0
        ? resolveOriginalGroupParts(uncachedCompactable, original[originalAssistantIdx].parts)
        : undefined;

    const summaries = await summarizeStagesOrDrop(deps, uncachedCompactable, originalPartsMap);

    // 写 cache 必须 await：本步 Cr 立即调 replayAll 读 cache，fire-and-forget 会形成竞态
    // → Cr cache miss → 本步丢 Cs 摘要。多 group 并发写。
    await Promise.all(
      uncachedCompactable.map(async (group, i) => {
        const result: CachedStageSummary = {
          ...summaries[i],
          displayTodoId: group.displayTodo.id,
          todoContent: group.displayTodo.content,
        };
        cached.set(group.anchorToolCallId, result);
        await writeStageCache(deps, group.anchorToolCallId, result);
      }),
    );
  }

  // 重组 assistant.parts：[prefix, ...completed groups（达标 → summary text；未达标 → 原 parts），suffix, ...active]
  const interleavedParts: UIParts = [];
  for (const group of completed) {
    if (compactableIds.has(group.anchorToolCallId)) {
      const summary = cached.get(group.anchorToolCallId)!;
      interleavedParts.push({
        type: "text",
        text: formatStageSummaryInline(summary),
      });
    } else {
      interleavedParts.push(...group.parts);
    }
  }

  const activeParts = active ? active.parts : [];
  const rebuiltAssistant: UIMessage = {
    ...assistant,
    parts: [...prefixParts, ...interleavedParts, ...suffixParts, ...activeParts],
  };

  // 仅记录达标的 anchors（未达标未压不记录）
  for (const group of compactable) {
    stageCompaction.applied.add(group.anchorToolCallId);
  }

  log.info("compaction.stage_compaction_done", {
    taskId: deps.taskId,
    assistantIdx: compactedAssistantIdx,
    completedStages: completed.length,
    compactableStages: compactable.length,
    inlinedStages: completed.length - compactable.length,
    cachedHits: compactable.length - uncachedCompactable.length,
    llmCalls: uncachedCompactable.length > 0 ? 1 : 0,
  });

  return [
    ...compacted.slice(0, compactedAssistantIdx),
    rebuiltAssistant,
    ...compacted.slice(compactedAssistantIdx + 1),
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

/**
 * 从 original parts 提取对应阶段的完整 parts。
 * Ct 不改变 write_todos 边界，对 original 运行 extractStageGroups 后按 anchorToolCallId 匹配。
 */
function resolveOriginalGroupParts(groups: StageGroup[], originalParts: UIParts): Map<string, UIParts> {
  const result = new Map<string, UIParts>();
  const { groups: originalGroups } = extractStageGroups(originalParts);

  for (const group of groups) {
    const match = originalGroups.find((og) => og.anchorToolCallId === group.anchorToolCallId);
    if (match) result.set(group.anchorToolCallId, match.parts);
  }

  return result;
}

// ============================================================================
// Live — Stage-aware LLM 摘要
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
 * 批量摘要 + D-tier drop 兜底。LLM 失败 → 为每个 group 合成 placeholder。
 *
 * **承诺**：永不返回 null —— 调用方拿到的永远是 `StageSummary[]`，长度等于 groups.length。
 * D0（重试）由内部 `[primary, fallback]` model loop 隐含覆盖；D1（drop）= 兜底；D2 = 上层。
 */
async function summarizeStagesOrDrop(
  deps: CompactionDeps,
  groups: StageGroup[],
  originalPartsMap?: Map<string, UIParts>,
): Promise<StageSummary[]> {
  const log = deps.logger.child({ module: "tier-segment" });
  const summaries = await batchSummarizeStages(deps, groups, originalPartsMap);
  if (summaries) return summaries;

  // D1 兜底：为每个 group 合成 drop placeholder
  log.warn("compaction.stage_batch_dropped", {
    taskId: deps.taskId,
    droppedCount: groups.length,
    reason: "LLM failed across all models (primary + fallback)",
  });
  return groups.map(makeDropStageSummary);
}

/**
 * 批量调用压缩 LLM 为多个已完成阶段生成摘要。
 *
 * 将所有未缓存的已完成组打包为一次 LLM 调用，schema 输出为 stages 数组。
 * 使用 original（未截断）的 parts 提高摘要质量。
 *
 * @returns StageSummary[] | null（LLM 失败或长度不匹配时返回 null）
 */
async function batchSummarizeStages(
  deps: CompactionDeps,
  groups: StageGroup[],
  originalPartsMap?: Map<string, UIParts>,
): Promise<StageSummary[] | null> {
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

  const result = await tryStructuredWithFallback(deps, {
    system: STAGE_COMPACTION_INSTRUCTIONS,
    prompt: stageBlocks.join("\n\n"),
    schema: stageBatchSummarySchema,
    logModule: "tier-segment",
    successEvent: "compaction.stage_batch_generated",
    failureEvent: "compaction.stage_batch_model_failed",
    // length-mismatch 也算一次失败 → 跳到 fallback model 重试
    validate: (out) => out.stages.length === groups.length,
  });
  return result ? result.output.stages : null;
}

// ============================================================================
// Live — Linear cutoff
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

/** 调用压缩 LLM 生成 linear cutoff 摘要，主模型失败时降级到 fallback */
async function createSummaryMessage(deps: CompactionDeps, messages: ModelMessage[]): Promise<UIMessage | null> {
  const result = await tryStructuredWithFallback(deps, {
    system: STEP_COMPACTION_INSTRUCTIONS,
    prompt: messages,
    schema: stepSummarySchema,
    logModule: "tier-segment",
    successEvent: "compaction.step_summary_generated",
    failureEvent: "compaction.step_summary_model_failed",
  });
  if (!result) return null;

  return {
    id: generateId(),
    role: "user",
    parts: [{ type: "text", text: formatStepSummary(result.output) }],
  };
}

/** 将结构化摘要序列化为文本 */
function formatStepSummary(s: StepSummaryOutput): string {
  return formatSections(
    `<task_reminder>\n${frameworkSummaryPreamble({ kind: "rounds" })}`,
    [
      { title: "Task Overview", text: s.taskOverview },
      { title: "Current State", items: s.currentState },
      { title: "Key Decisions & Discoveries", items: s.keyDecisions },
      { title: "File Changes", items: s.fileChanges.map((f) => `\`${f.path}\`: ${f.description}`) },
      { title: "Next Steps", items: s.nextSteps, bullet: "- [ ] " },
      { title: "Preserve", text: s.preserve },
    ],
    "</task_reminder>",
  );
}

const PLAN_ANCHOR_TOOL = TOOL_NAME_WRITE_TODOS;

/**
 * 计算摘要边界：从尾部往前按体积累加，保留累计占 `target × SUMMARY_KEEP_BUDGET_RATIO` 的尾段。
 *
 * 替代旧的"保留最近 N 个 tool parts"个数语义 —— 一条消息体积爆炸时
 * 个数保护会把整个预算留给尾段，摘要无从下手。改为体积驱动后，尾段体积受上限约束。
 *
 * 硬约束（语义锚点，与体积保护合取取最小）：
 *   1. 不能超过最后一条 user 消息（否则用户当前请求被摘要掉）
 *   2. 不能超过最后一个 write_todos（计划锚点，当前计划状态不可丢失）
 */
function calcCutoffIndex(messages: UIMessage[], target: number): number {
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
  const keepBudget = Math.floor(target * SUMMARY_KEEP_BUDGET_RATIO);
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
 * 过滤掉已有的 framework-injected 摘要内容，避免对摘要再摘要。
 *
 * 识别口径见 `utils.ts` 的 `isFrameworkSummaryText`（特征短语 `FRAMEWORK_MARKER_PHRASE`）。
 *
 * 处理方式两种：
 *   - **user 消息**：整条 framework summary message → 直接过滤掉
 *   - **assistant 消息**：剥离 inline summary text part，保留其余 parts。
 *     若 assistant 仅由 summary parts 组成（罕见），整条丢弃。
 */
function filterExistingSummaries(messages: UIMessage[]): UIMessage[] {
  const result: UIMessage[] = [];
  for (const m of messages) {
    if (m.role === "user") {
      const hasSummary = m.parts.some((p) => p.type === "text" && isFrameworkSummaryText(p.text));
      if (!hasSummary) result.push(m);
      continue;
    }
    if (m.role === "assistant") {
      const hasSummary = m.parts.some((p) => p.type === "text" && isFrameworkSummaryText(p.text));
      if (!hasSummary) {
        result.push(m);
        continue;
      }
      const filteredParts = m.parts.filter((p) => !(p.type === "text" && isFrameworkSummaryText(p.text)));
      if (filteredParts.length === 0) continue;
      result.push({ ...m, parts: filteredParts });
      continue;
    }
    result.push(m);
  }
  return result;
}

// ============================================================================
// Replay — Stage 还原
// ============================================================================

/**
 * 单 round 场景：还原最多 1 个 assistant。restoreRoundCompactions 调用。
 */
export async function applyStageRestorationSingleRound(
  messages: UIMessage[],
  stageIds: ReadonlySet<string>,
  deps: CompactionDeps,
): Promise<UIMessage[]> {
  const assistantIdx = messages.findIndex((m) => m.role === "assistant");
  if (assistantIdx < 0) return messages;

  const restored = await tryRestoreStageAt(messages, assistantIdx, stageIds, deps);
  return restored ?? messages;
}

/**
 * 遍历全部 assistant，按 stageIds 从缓存还原已应用的 stage 摘要。
 *
 * 外部调用方（step-compactor）在每步 prepareStep 开头调用，使 stepMessages 里所有
 * 历史 assistant 的已完成 stage 都回到"inline summary text part 内嵌 assistant.parts"形态，
 * 与 live tryStageCompactionAt 输出 byte-identical（保 prompt cache）。
 */
export async function applyStageRestorationAllRounds(
  messages: UIMessage[],
  stageIds: ReadonlySet<string>,
  deps: CompactionDeps,
): Promise<UIMessage[]> {
  if (stageIds.size === 0) return messages;

  let result = messages;
  let i = 0;
  while (i < result.length) {
    if (result[i].role !== "assistant") {
      i++;
      continue;
    }
    const restored = await tryRestoreStageAt(result, i, stageIds, deps);
    if (restored) result = restored;
    // 还原是"原 assistant ↦ rebuilt assistant"原位替换（不改条数），无论是否还原都跳过当前位置。
    i++;
  }
  return result;
}

/**
 * 还原单个 assistant 的 stage 摘要 —— 与 `tryStageCompactionAt` **同输出 shape**。
 *
 * 必须 byte-identical 的原因：跨步压缩缓存依赖 Anthropic prompt cache；live 与 replay 形态
 * 不一致会让 cache key 每步失效，token 成本数倍上涨。
 *
 * 输出布局（与 live 对齐）：
 *   assistant.parts = [...prefix, ...interleaved, ...suffix, ...activeParts]
 *
 * interleaved 按 completed group 时序排列：
 *   - g.completed && stageIds.has(anchor) && cache hit → 一条 inline summary text part
 *   - 否则（未达标 / 未应用 / cache miss）            → 原 group.parts inline
 */
async function tryRestoreStageAt(
  messages: UIMessage[],
  assistantIdx: number,
  stageIds: ReadonlySet<string>,
  deps: CompactionDeps,
): Promise<UIMessage[] | null> {
  const assistant = messages[assistantIdx];
  const { groups, prefixParts, suffixParts, hasStages } = extractStageGroups(assistant.parts);
  if (!hasStages) return null;

  const targetedCompleted = groups.filter((g) => g.completed && stageIds.has(g.anchorToolCallId));
  if (targetedCompleted.length === 0) return null;

  // 并发读缓存（缺失 → 该 group 退化保留原 parts，与 live 路径"未达标 inline"语义对齐）
  const cacheByAnchor = new Map<string, Awaited<ReturnType<typeof readStageCache>>>();
  await Promise.all(
    targetedCompleted.map(async (g) => {
      cacheByAnchor.set(g.anchorToolCallId, await readStageCache(deps, g.anchorToolCallId));
    }),
  );

  // 至少一个 stageIds 命中缓存才算还原；否则回退原 assistant
  const anyCached = [...cacheByAnchor.values()].some(Boolean);
  if (!anyCached) return null;

  const interleavedParts: UIParts = [];
  for (const group of groups) {
    if (!group.completed) continue;

    const cached = stageIds.has(group.anchorToolCallId) ? cacheByAnchor.get(group.anchorToolCallId) : null;
    if (cached) {
      interleavedParts.push({ type: "text", text: formatStageSummaryInline(cached) });
    } else {
      // 不在 stageIds（未压）/ cache miss → 保留原 parts inline（与 live 未达标分支同形）
      interleavedParts.push(...group.parts);
    }
  }

  const active = groups.find((g) => !g.completed);
  const activeParts = active ? active.parts : [];
  const rebuiltAssistant: UIMessage = {
    ...assistant,
    parts: [...prefixParts, ...interleavedParts, ...suffixParts, ...activeParts],
  };

  return [...messages.slice(0, assistantIdx), rebuiltAssistant, ...messages.slice(assistantIdx + 1)];
}

// ============================================================================
// Stage 分组（按 write_todos 边界切段）
// ============================================================================

/**
 * 从单条 assistant UIMessage 的 parts 中提取阶段分组。
 *
 * 后端简化版，参考前端 computeMergedParts（use-agent-message.ts）。
 * 去掉了流式、引用稳定化、跳过任务占位等 UI 关注点，仅做语义分组。
 *
 * 分组规则：
 *   - 每次 write_todos 的 displayTodo 变化即为阶段边界
 *   - 同一 displayTodo 的连续 write_todos 归入同一组
 *   - 已完成的组（有后续组或 allDone）可被压缩
 *   - 活跃组（最后一个未完成的组）保持 raw
 */
export function extractStageGroups(parts: UIParts): StageGroupingResult {
  const groups: StageGroup[] = [];
  const prefixParts: UIPart[] = [];
  const suffixParts: UIPart[] = [];

  let currentGroup: MutableGroup | null = null;
  let currentAllDone = false;
  let partIndex = 0;

  for (const part of parts) {
    // ── 非 write_todos part ──
    if (!isWriteTodosPart(part)) {
      if (!currentGroup) {
        // 首个 write_todos 前的 parts（开场思考等）
        prefixParts.push(part);
      } else if (currentAllDone) {
        // 当前组已全部完成 → flush 后作为孤立 part
        flushGroup(groups, currentGroup, true);
        currentGroup = null;
        currentAllDone = false;
        suffixParts.push(part);
      } else {
        // 作为当前组的 subpart
        currentGroup.parts.push(part);
      }
      partIndex++;
      continue;
    }

    // ── write_todos part ──
    const todos = getTodos(part);
    const displayTodo = getDisplayTodo(todos);
    const toolCallId = (part as { toolCallId: string }).toolCallId;

    if (!currentGroup) {
      // 首个 write_todos → 创建新组
      currentGroup = createGroup(displayTodo, toolCallId, todos, part, partIndex);
      currentAllDone = computeAllDone(todos);
    } else {
      const isSameDisplayTodo = currentGroup.displayTodo.id === displayTodo?.id;

      if (isSameDisplayTodo) {
        // 同一 displayTodo → 更新当前组的锚点
        updateGroupAnchor(currentGroup, toolCallId, todos, part);
        currentAllDone = computeAllDone(todos);
      } else {
        // displayTodo 变化 → flush 前一个组为已完成，创建新组
        flushGroup(groups, currentGroup, true);
        currentGroup = createGroup(displayTodo, toolCallId, todos, part, partIndex);
        currentAllDone = computeAllDone(todos);
      }
    }

    partIndex++;
  }

  // 收尾：flush 最后一个组（allDone 时标记为已完成，允许被压缩）
  if (currentGroup) {
    flushGroup(groups, currentGroup, currentAllDone);
  }

  return {
    groups,
    prefixParts,
    suffixParts,
    hasStages: groups.length > 0,
  };
}

/** 可变的组构建状态（仅供 extractStageGroups 内部用） */
interface MutableGroup {
  displayTodo: StageDisplayTodo;
  anchorToolCallId: string;
  parts: UIPart[];
  startPartIndex: number;
  todos: TodoItem[];
}

function isWriteTodosPart(part: UIPart): boolean {
  return isToolUIPart(part) && getToolName(part) === TOOL_NAME_WRITE_TODOS;
}

function getTodos(part: UIPart): TodoItem[] | undefined {
  const output = (part as { output?: WriteTodosOutput }).output;
  const input = (part as { input?: WriteTodosInput }).input;
  return output?.todos ?? input?.todos;
}

function computeAllDone(todos: TodoItem[] | undefined): boolean {
  return todos?.every((t) => t.status === "done") ?? false;
}

function createGroup(
  displayTodo: TodoItem | undefined,
  toolCallId: string,
  todos: TodoItem[] | undefined,
  part: UIPart,
  startIndex: number,
): MutableGroup {
  return {
    displayTodo: displayTodo
      ? { id: displayTodo.id, content: displayTodo.content, status: displayTodo.status }
      : { id: "", content: "", status: "" },
    anchorToolCallId: toolCallId,
    parts: [part],
    startPartIndex: startIndex,
    todos: todos ?? [],
  };
}

function updateGroupAnchor(group: MutableGroup, toolCallId: string, todos: TodoItem[] | undefined, part: UIPart): void {
  group.anchorToolCallId = toolCallId;
  if (todos) group.todos = todos;
  group.parts.push(part);
}

function flushGroup(groups: StageGroup[], group: MutableGroup, completed: boolean): void {
  groups.push({
    displayTodo: group.displayTodo,
    anchorToolCallId: group.anchorToolCallId,
    parts: group.parts,
    startPartIndex: group.startPartIndex,
    completed,
    todos: group.todos,
  });
}

// ============================================================================
// Effective tokens（SEGMENT_MIN_TOKENS gate 用）
// ============================================================================

/**
 * 计算 Cs 段在当前 Ct 状态下的 effective tokens。
 *
 * 段内每个 ToolUIPart：
 *   - 在 Ct 中（已 per-tool 压缩）→ 计 TOOL_TARGET_TOKENS
 *   - 不在 Ct 中（raw）            → 计 estimateTokens(part)
 * 段内非 tool part（text / step-start / reasoning）：原样计入。
 *
 * 不调 LLM、不读 cache，纯算术。
 */
export function countEffectiveSegmentTokens(group: StageGroup, ct: ReadonlySet<string>): number {
  let total = 0;
  for (const part of group.parts) {
    if (isToolUIPart(part)) {
      const toolCallId = (part as { toolCallId: string }).toolCallId;
      total += ct.has(toolCallId) ? TOOL_TARGET_TOKENS : estimateTokens(part);
    } else {
      total += estimateTokens(part as UIPart);
    }
  }
  return total;
}

// ============================================================================
// D1 兜底（stage / linear cutoff）
// ============================================================================

/**
 * 为 Cs B 路径的失败 stage 生成 drop placeholder。
 *
 * 形态：合法 `StageSummary` 结构（与正常摘要同 shape），但内容是占位符 ——
 * 调用方 `tryStageCompactionAt` 拿到的永远是合法 summary，无需 try/catch。
 *
 * 占位文本说明：
 *   - 列出被 drop 的 tool 名 + 数量（agent 至少知道这段做过什么类型的事）
 *   - 提示 read_file({toolCallId}.json) 可在 .compact.json offload 中取回原始数据
 *   - 标注 `[STAGE DROPPED]` 让 agent 推理时识别这不是真实阶段总结
 */
export function makeDropStageSummary(group: StageGroup): StageSummary {
  const toolParts = group.parts.filter(isToolUIPart);
  const counts = new Map<string, number>();
  for (const p of toolParts) {
    const name = getToolName(p);
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  const stats = [...counts.entries()].map(([n, c]) => `${c}× ${n}`).join(", ") || "no tool calls";

  return {
    stageGoal: `[STAGE DROPPED] LLM compaction failed for stage "${group.displayTodo.content}". ${toolParts.length} tool calls (${stats}) lost narrative detail; original input/output preserved in .compact.json offload — agent may read_file({toolCallId}.json) to recover specifics if needed.`,
    results: [],
    fileChanges: [],
    keyDecisions: [],
  };
}

/**
 * 为 Cs linear cutoff 路径的 LLM 摘要失败生成 D1 drop placeholder。
 *
 * 触发场景：linear cutoff 调 LLM 生成 [0..cutoff] 区间摘要时主+fallback 都失败。
 * 本函数把这段消息合并成一条占位 user message，至少消除该区间体积，避免后续 tier 提前 throw。
 *
 * @param messageCount  被合并的原消息条数（来自 cutoff 区间）
 * @param offloadPath   原始消息落盘路径（来自 offloadToSandbox）；null 表示落盘也失败
 */
export function makeDropLinearPlaceholder(messageCount: number, offloadPath: string | null): UIMessage {
  const recoveryHint = offloadPath
    ? `Use read_file("${offloadPath}") to recover specifics if needed.`
    : `Original content unavailable (offload write failed).`;

  return {
    id: `linear_drop_${Date.now()}`,
    role: "user",
    parts: [
      {
        type: "text",
        text: wrapTaskReminder(
          `[LINEAR DROPPED] ${messageCount} earlier messages compacted to placeholder (LLM summarization unavailable). ${recoveryHint}`,
        ),
      },
    ],
  } as UIMessage;
}

// ============================================================================
// 统一格式（live + replay 共用，保 prompt cache）
// ============================================================================

/**
 * 单 stage 摘要的 inline 文本格式（Cs summary part）。
 *
 * 嵌入位置：当前 R 的 assistant UIMessage.parts 数组内（不是独立 message）。
 * 转 ModelMessage 后该 text 进入 assistant message 的 content 数组——
 * LLM 视角："agent 自己回顾了之前做过的某段工作"。
 *
 * 跨步重放（applyStageRestorationAllRounds）也复用此格式 —— 保证
 * live↔replay byte-identical，否则 Anthropic prompt cache 每步失效。
 */
export function formatStageSummaryInline(s: CachedStageSummary): string {
  return formatSections(
    `<task_reminder>\n${frameworkSummaryPreamble({ kind: "stage", stageName: s.todoContent })}`,
    [
      { title: "Goal", text: s.stageGoal },
      { title: "Results", items: s.results },
      { title: "File Changes", items: s.fileChanges.map((f) => `\`${f.path}\`: ${f.description}`) },
      { title: "Key Decisions", items: s.keyDecisions },
    ],
    "</task_reminder>",
  );
}
