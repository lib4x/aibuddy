/**
 * Compaction 编排层
 *
 * restoreMessages — 递进压缩 + 构建 roundFallbacks
 * createStepCompactor — 运行时动态压缩
 */

import { generateId, type ModelMessage, type StepResult, type ToolSet } from "ai";

import type { ZapvolMessage } from "@zapvol/common";

import type { CompactionCheckpoint } from "../types";
import { restoreRoundCompactions } from "./compaction-restorer";
import { BUDGET_RATIO } from "./config";
import { formatRoundSummary } from "./round-summarizer";
import { compact } from "./step-compactor";
import type { CompactionDeps, IndexedRound, MessageCompaction, RoundFallback, StepCompactorOptions } from "./types";
import { estimateTokens, sanitizeFileParts, toModelMessages } from "./utils";

/** Zero-value checkpoint — used when no prior checkpoint is provided. */
const EMPTY_CHECKPOINT: CompactionCheckpoint = {
  compactedRounds: { summarized: 0, dropped: 0 },
  compactedToolIds: [],
  compactedStageIds: [],
};

// ============================================================================
// 类型
// ============================================================================

export interface InitialMessagesResult {
  initialModelMessages: ModelMessage[];
  initialMessageCount: number;
  /** raw round 的 RoundSummary 降级方案（从旧到新），step compactor 按序使用 */
  roundFallbacks: RoundFallback[];
  /**
   * Plan 阶段决策的 round 压缩分区（从最旧开始连续计数）。
   *
   * 用于跨轮次持久化：finalizeRound 将此值与 runtime roundCompactedCount 合并写入
   * TaskMetadata.compactedRounds，与 contextTokens 配对描述"上一轮末的压缩边界"。
   */
  planCompactedRounds: { summarized: number; dropped: number };
}

/**
 * 每轮状态:
 *   raw     — 原始消息，完整保留（Un + An 所有 steps）
 *   summary — 用 RoundSummary 替换（Un + An → 一条摘要消息）
 *   dropped — 直接丢弃（最旧的摘要轮次，tokens 仍不够时移除）
 */
type RoundStatus = "raw" | "summary" | "dropped";

// ============================================================================
// 公开 API
// ============================================================================

/**
 * 准备 agent 初始消息（三层压缩决策 + 前置还原一次性完成）。
 *
 * 流程：
 *   1. 预估总 tokens（精确值 lastContextTokens + 新 user 消息估算）
 *   2. 按 priorCompactedRounds 初始化 roundStatus（round 层继承 Rn 末边界）
 *   3. 未超阈值 → 维持初始态；超出 → phase 1/2 增量压缩
 *   4. buildResult 一次遍历：
 *      - summary/dropped round → 直接输出（或跳过）
 *      - raw round → 内部调用 restoreRoundCompactions（tool + stage 层前置还原）
 *                  → 基于还原后长度构建 roundFallback（位置天然正确）
 *
 * 输出结构: [RoundSummary...前缀] + [raw rounds（可能含内嵌 stage summary）...] + [Un]
 *
 * @param messages       DB 中的完整消息列表（ZapvolMessage[]）
 * @param compactionMap  assistant message ID → MessageCompaction（含 RoundSummary + token 数）
 * @param deps           压缩依赖（taskId + storage + createModel + contextWindow + compactionModelId）
 * @param checkpoint     上一轮末的压缩快照（contextTokens + 三层压缩 index）。省略时视为首轮。
 * @returns initialModelMessages — 发给 LLM 的初始消息（已前置还原，状态 ≡ Rn 末）
 * @returns initialMessageCount  — 前缀中的 round 摘要消息数（step compactor 跳过不处理）
 * @returns roundFallbacks       — raw round 的 RoundSummary 降级方案（start/length 反映还原后布局）
 * @returns planCompactedRounds  — Plan 阶段决策的 round 压缩分区（finalizeRound 持久化用）
 */
export async function restoreMessages(
  messages: ZapvolMessage[],
  compactionMap: Map<string, MessageCompaction>,
  deps: CompactionDeps,
  checkpoint?: CompactionCheckpoint,
): Promise<InitialMessagesResult> {
  const { contextTokens, compactedRounds, compactedToolIds, compactedStageIds } = checkpoint ?? EMPTY_CHECKPOINT;
  const log = deps.logger.child({ module: "compaction-orchestrator" });

  /** 预算：contextWindow 的 80%，超过此值需要压缩 */
  const budget = Math.floor(deps.contextWindow * BUDGET_RATIO);
  /** 所有完整轮次 [R1, R2, ..., Rn-1] + 未配对尾部（通常是新 Un） */
  const { rounds, tail } = splitRoundsAndTail(messages);

  // ── Step 1: 预估总 tokens ─────────────────────────────────────
  // contextTokens 是上一轮末 LLM 实测的精确值，反映"当时的压缩态"。
  // compactedRounds 描述该压缩态（最旧 N 个 round 的 summary/dropped 分区），
  // 据此对齐本轮初始状态，保证 estimatedTotal 的语义与初始 roundStatus 一致。
  const estimatedTotal = contextTokens != null ? contextTokens + estimateTokens(tail) : estimateTokens(messages);

  // ── Step 2: 决定每轮状态 ──────────────────────────────────────
  const roundStatus = resolveRoundStatus(rounds, compactionMap, estimatedTotal, budget, compactedRounds);

  const planCompactedRounds = {
    summarized: roundStatus.filter((s) => s === "summary").length,
    dropped: roundStatus.filter((s) => s === "dropped").length,
  };
  const needsCompaction = estimatedTotal > budget;
  log.info("compaction.initial_decision", {
    taskId: deps.taskId,
    rounds: rounds.length,
    tailMessages: tail.length,
    estimatedTotal,
    budget,
    contextWindow: deps.contextWindow,
    needsCompaction,
    priorCompactedRounds: compactedRounds,
    priorCompactedToolIds: compactedToolIds.length,
    priorCompactedStageIds: compactedStageIds.length,
    ...planCompactedRounds,
    rawCount: roundStatus.filter((s) => s === "raw").length,
  });

  // ── Step 3: 一次遍历构建 ModelMessage[] + roundFallbacks ──────
  // 对每个 raw round 在此内部做 tool/stage 前置还原 — 保证 fallback 的 start/length
  // 反映还原后布局，不会出现 post-process 调整带来的位置失配。
  const priorToolIdSet = compactedToolIds.length > 0 ? new Set(compactedToolIds) : undefined;
  const priorStageIdSet = compactedStageIds.length > 0 ? new Set(compactedStageIds) : undefined;
  const built = await buildResult(rounds, roundStatus, compactionMap, tail, deps, priorToolIdSet, priorStageIdSet);
  return { ...built, planCompactedRounds };
}

/**
 * 创建 prepareStep 用的步骤内压缩函数。
 *
 * 封装冷却状态和 roundFallbacks（从 restoreMessages 传入）。
 * 返回函数在每步 LLM 调用前执行三级压缩：
 *   ① 滑动降级：raw round → RoundSummary（零 LLM 调用，从旧到新逐个）
 *   ② 工具截断：旧 tool parts 通过 ServerToolConfig.compact 压缩
 *   ③ LLM 摘要：当前轮 steps 超阈值时调用压缩 LLM 生成续写摘要
 */
export function createStepCompactor(
  deps: CompactionDeps,
  initialMessageCount: number,
  roundFallbacks: RoundFallback[],
  lastContextTokens?: number,
) {
  const options: StepCompactorOptions = {
    initialCount: initialMessageCount,
    summarizationCooldown: { lastSummaryTokens: 0 },
    deps,
    roundFallbacks: [...roundFallbacks],
    truncationState: { tools: new Set(), totalReduction: 0 },
    stageState: { applied: new Set() },
    lastContextTokens,
    roundCompactedCount: 0,
  };

  const log = deps.logger.child({ module: "step-compactor" });

  const prepareStep = async (messages: ModelMessage[], steps: StepResult<ToolSet>[]): Promise<ModelMessage[]> => {
    try {
      return await compact(messages, steps, options);
    } catch (error) {
      log.error("compaction.step_compact_failed", { taskId: deps.taskId, step: steps.length, error });
      return messages;
    }
  };

  return {
    prepareStep,
    /** 运行时被 compactRounds 消费的 fallback 数（round 层 index） */
    get roundCompactedCount(): number {
      return options.roundCompactedCount;
    },
    /** 本轮截断过的 toolCallId 列表（tool 层 index） */
    get compactedToolIds(): string[] {
      return Array.from(options.truncationState.tools);
    },
    /** 本轮应用过 stage 摘要的 anchorToolCallId 列表（stage 层 index） */
    get compactedStageIds(): string[] {
      return Array.from(options.stageState.applied);
    },
  };
}

// ============================================================================
// 压缩决策
// ============================================================================

/**
 * 决定每轮的压缩状态。
 *
 * 初始化：从最旧起，按 priorCompactedRounds 精确还原上一轮末的 dropped/summary 分区。
 *   - 前 dropped 个 compactable → "dropped"
 *   - 接下来 summarized 个 compactable → "summary"
 *   - 跳过没有 compaction 数据的轮次（与上一轮 phase 1 的"compactable 选择"语义对齐）
 *
 * 未超阈值 → 维持初始态（上一轮的压缩决策延续）。
 * 超出 → Phase 1: 对剩余 raw 轮次从旧到新用 RoundSummary 替换。
 *       → Phase 2: 仍超预算 → 从旧到新丢弃最旧的 summary 轮次。
 *
 * @param rounds               完整轮次列表
 * @param compactionMap        assistant ID → MessageCompaction（含 originalTokens / summaryTokens）
 * @param estimatedTotal       预估的总 token 数
 * @param budget               上下文预算（contextWindow × 0.8）
 * @param priorCompactedRounds 上一轮末的 round 压缩分区 { summarized, dropped }，默认全 0
 * @returns 每轮的状态数组，与 rounds 一一对应
 */
function resolveRoundStatus(
  rounds: IndexedRound[],
  compactionMap: Map<string, MessageCompaction>,
  estimatedTotal: number,
  budget: number,
  priorCompactedRounds: { summarized: number; dropped: number } = { summarized: 0, dropped: 0 },
): RoundStatus[] {
  // ── 初始化：精确还原上一轮末的 dropped/summary 分区 ──────────
  // 按"前 K 个 compactable 轮次"语义而非"前 K 个位置"，与 phase 1 的选择一致。
  // 这样即使中间有无 compaction 的 gap（异步生成失败），也能正确恢复上一轮压缩状态。
  const { dropped: priorDropped, summarized: priorSummarized } = priorCompactedRounds;
  const status: RoundStatus[] = rounds.map(() => "raw");
  let droppedApplied = 0;
  let summarizedApplied = 0;
  for (let i = 0; i < rounds.length && droppedApplied + summarizedApplied < priorDropped + priorSummarized; i++) {
    const compaction = compactionMap.get(rounds[i].assistant.id);
    if (!compaction?.summaryTokens) continue;
    if (droppedApplied < priorDropped) {
      status[i] = "dropped";
      droppedApplied++;
    } else {
      status[i] = "summary";
      summarizedApplied++;
    }
  }

  if (estimatedTotal <= budget) return status;

  /** 获取某轮的原始 token 数（优先用 compaction 精确值，fallback 为估算） */
  const getOriginalTokens = (i: number) => {
    const roundCompaction = compactionMap.get(rounds[i].assistant.id);
    return roundCompaction?.originalTokens ?? estimateTokens([rounds[i].user, rounds[i].assistant]);
  };

  /** 剩余待压缩量，每次替换后递减，≤ 0 时停止 */
  let remaining = estimatedTotal - budget;

  // ── Phase 1: 从旧到新用 RoundSummary 逐轮替换 ───────────────
  for (let i = 0; i < rounds.length; i++) {
    if (remaining <= 0) break;
    if (status[i] !== "raw") continue;

    const compaction = compactionMap.get(rounds[i].assistant.id);
    if (!compaction?.summaryTokens) continue;

    const reduction = getOriginalTokens(i) - compaction.summaryTokens;
    if (reduction > 0) {
      status[i] = "summary";
      remaining -= reduction;
    }
  }

  // ── Phase 2: 仍超预算 → 从旧到新丢弃最旧的 summary 轮次 ────
  // 这些摘要描述的是早期操作，对当前任务决策影响微乎其微
  if (remaining > 0) {
    for (let i = 0; i < rounds.length; i++) {
      if (remaining <= 0) break;
      if (status[i] !== "summary") continue;

      const compaction = compactionMap.get(rounds[i].assistant.id);
      if (!compaction?.summaryTokens) continue;

      status[i] = "dropped";
      remaining -= compaction.summaryTokens;
    }
  }

  return status;
}

// ============================================================================
// 构建结果
// ============================================================================

/**
 * 根据 roundStatus 一次遍历构建 ModelMessage[] + roundFallbacks。
 *
 * 对每轮：
 *   dropped → 跳过（直接丢弃）
 *   summary → 转为 1 条 summary ModelMessage
 *   raw     → 分段转为 ModelMessage，记录位置 + 构建 fallback
 */
async function buildResult(
  rounds: IndexedRound[],
  roundStatus: RoundStatus[],
  compactionMap: Map<string, MessageCompaction>,
  tail: ZapvolMessage[],
  deps: CompactionDeps,
  priorCompactedToolIds: ReadonlySet<string> | undefined,
  priorCompactedStageIds: ReadonlySet<string> | undefined,
): Promise<Omit<InitialMessagesResult, "planCompactedRounds">> {
  /** 最终输出的 ModelMessage 数组，按顺序追加 */
  const modelMessages: ModelMessage[] = [];
  /** raw round 的降级方案（从旧到新），step compactor 按序消费 */
  const roundFallbacks: RoundFallback[] = [];
  /** 前缀中的摘要消息数，step compactor 跳过这些不处理 */
  let summaryCount = 0;

  // ── 遍历每轮，按状态生成对应的 ModelMessage ──────────────────
  for (let i = 0; i < rounds.length; i++) {
    const round = rounds[i];
    const compaction = compactionMap.get(round.assistant.id);

    switch (roundStatus[i]) {
      // dropped: 直接丢弃，不输出任何消息
      case "dropped":
        break;

      // summary: Un+An 替换为一条摘要 user message
      case "summary": {
        if (compaction) {
          const text = formatRoundSummary(compaction.roundSummary, compaction.offloadPath);
          const summaryModel = await toModelMessages([
            sanitizeFileParts({
              id: generateId(),
              role: "user",
              parts: [{ type: "text", text: `[Round summary]\n${text}` }],
            } as ZapvolMessage),
          ]);
          modelMessages.push(...summaryModel);
          summaryCount++;
        }
        break;
      }

      // raw: 完整保留，做 tool/stage 前置还原后构建 fallback
      case "raw": {
        // 记录该 round 在 ModelMessage[] 中的起始位置
        const start = modelMessages.length;

        // user + assistant 一起转换，保证 tool-call / tool-result 关联正确
        let roundModel = await toModelMessages([sanitizeFileParts(round.user), sanitizeFileParts(round.assistant)]);

        // Per-round 前置还原：按 Rn 末 index 套用 tool / stage 缓存。
        // 内部可能插入 stage summary 消息 → roundModel.length 反映还原后真实长度，
        // 下方构建 fallback 时直接用此长度，天然正确。
        if (priorCompactedToolIds || priorCompactedStageIds) {
          roundModel = await restoreRoundCompactions(roundModel, priorCompactedToolIds, priorCompactedStageIds, deps);
        }

        modelMessages.push(...roundModel);

        // 有 RoundSummary 可用 → 构建 fallback（记录位置 + 替换内容 + 节省量）
        // step compactor 在 inputTokens 超阈值时，按 roundFallbacks 顺序（旧→新）逐个替换。
        // 注意 tokenReduction 以 pre-restoration originalTokens 计算；若 stage 还原缩小了 round，
        // 实际节省量小于此值 — 属于可接受的"过高估 → 过压缩"的安全偏差。
        if (compaction?.summaryTokens) {
          const text = formatRoundSummary(compaction.roundSummary, compaction.offloadPath);
          const originalTokens = compaction.originalTokens ?? estimateTokens([round.user, round.assistant]);
          roundFallbacks.push({
            start,
            length: roundModel.length,
            summaryMessage: { role: "user", content: `[Round summary]\n${text}` },
            tokenReduction: originalTokens - compaction.summaryTokens,
          });
        }
        break;
      }
    }
  }

  // ── tail: 未配对的尾部消息（通常是新 Un）────────────────────
  if (tail.length > 0) {
    const tailModel = await toModelMessages(tail.map(sanitizeFileParts));
    modelMessages.push(...tailModel);
  }

  return { initialModelMessages: modelMessages, initialMessageCount: summaryCount, roundFallbacks };
}

// ============================================================================
// 消息解析
// ============================================================================

/**
 * 将消息列表拆分为完整轮次 + 未配对的尾部消息。
 *
 * 标准场景:
 *   输入: [U1, A1, U2, A2, U3]
 *   输出: rounds=[{U1,A1}, {U2,A2}], tail=[U3]
 *
 * 连续 user 消息场景（如用户连发多条、或 HITL 追加消息）:
 *   输入: [U1, U2, A1, U3]
 *   输出: rounds=[{U1∪U2, A1}], tail=[U3]
 *   连续 user 的 parts 合并为一条，保留第一条的 id/索引。
 */
function splitRoundsAndTail(messages: ZapvolMessage[]): { rounds: IndexedRound[]; tail: ZapvolMessage[] } {
  const rounds: IndexedRound[] = [];
  let roundUser: { msg: ZapvolMessage; idx: number } | null = null;

  for (let i = 0; i < messages.length; i++) {
    const msg = messages[i];
    if (msg.role === "user") {
      if (roundUser) {
        // 连续 user 消息：合并 parts 到一条，避免前一条丢失
        const merged = roundUser.msg as ZapvolMessage & { role: "user" };
        roundUser = {
          msg: { ...merged, parts: [...merged.parts, ...msg.parts] } as ZapvolMessage,
          idx: roundUser.idx,
        };
      } else {
        roundUser = { msg, idx: i };
      }
    } else if (msg.role === "assistant" && roundUser) {
      rounds.push({
        user: roundUser.msg,
        assistant: msg,
        userIdx: roundUser.idx,
        assistantIdx: i,
      });
      roundUser = null;
    }
  }

  // 循环结束后 roundUser 即为唯一未配对的尾部（已合并连续 user）
  const tail: ZapvolMessage[] = roundUser ? [roundUser.msg] : [];
  return { rounds, tail };
}
