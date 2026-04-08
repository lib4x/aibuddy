/**
 * Compaction 编排层
 *
 * prepareInitialMessages — 递进压缩 + 构建 roundFallbacks
 * createStepCompactor — 运行时动态压缩
 */

import { generateId, type ModelMessage, type StepResult, type ToolSet } from "ai";

import type { ZapvolMessage } from "@zapvol/common";

import { BUDGET_RATIO } from "./config";
import { formatRoundSummary } from "./round-summarizer";
import { compact } from "./step-compactor";
import type { CompactionDeps, IndexedRound, MessageCompaction, RoundFallback, StepCompactorOptions } from "./types";
import { estimateTokens, sanitizeFileParts, toModelMessages } from "./utils";

// ============================================================================
// 类型
// ============================================================================

export interface InitialMessagesResult {
  initialModelMessages: ModelMessage[];
  initialMessageCount: number;
  /** raw round 的 RoundSummary 降级方案（从旧到新），step compactor 按序使用 */
  roundFallbacks: RoundFallback[];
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
 * 准备 agent 初始消息。
 *
 * 流程：
 *   1. 预估总 tokens（精确值 lastContextTokens + 新 user 消息估算）
 *   2. 未超阈值 → 全量原始
 *   3. 超出 → 递进压缩：
 *      Phase 1: 从旧到新用 RoundSummary 替换，直到低于阈值
 *      Phase 2: 仍超预算 → 从旧到新丢弃最旧的 summary 轮次
 *   4. 一次遍历：构建 ModelMessage[] + 记录 roundFallbacks
 *
 * 输出结构: [RoundSummary...] + [raw rounds...] + [Un]
 *
 * @param messages         DB 中的完整消息列表（ZapvolMessage[]）
 * @param compactionMap    assistant message ID → MessageCompaction（含 RoundSummary + token 数）
 * @param deps             压缩依赖（taskId + storage + createModel + contextWindow + compactionModelId）
 * @param lastContextTokens 上一轮末尾的上下文 token 总量（精确值，首轮为 undefined）
 * @returns initialModelMessages — 发给 LLM 的初始消息
 * @returns initialMessageCount — 前缀中的摘要消息数（step compactor 跳过不处理）
 * @returns roundFallbacks — raw round 的 RoundSummary 降级方案（从旧到新），step compactor 按序消费
 */
export async function prepareInitialMessages(
  messages: ZapvolMessage[],
  compactionMap: Map<string, MessageCompaction>,
  deps: CompactionDeps,
  lastContextTokens?: number,
): Promise<InitialMessagesResult> {
  const log = deps.logger.child({ module: "compaction-orchestrator" });

  /** 预算：contextWindow 的 80%，超过此值需要压缩 */
  const budget = Math.floor(deps.contextWindow * BUDGET_RATIO);
  /** 所有完整轮次 [R1, R2, ..., Rn-1] + 未配对尾部（通常是新 Un） */
  const { rounds, tail } = splitRoundsAndTail(messages);

  // ── Step 1: 预估总 tokens ─────────────────────────────────────
  const estimatedTotal =
    lastContextTokens != null ? lastContextTokens + estimateTokens(tail) : estimateTokens(messages);

  // ── Step 2: 决定每轮状态 ──────────────────────────────────────
  const roundStatus = resolveRoundStatus(rounds, compactionMap, estimatedTotal, budget);

  const needsCompaction = estimatedTotal > budget;
  log.info("compaction.initial_decision", {
    taskId: deps.taskId,
    rounds: rounds.length,
    tailMessages: tail.length,
    estimatedTotal,
    budget,
    contextWindow: deps.contextWindow,
    needsCompaction,
    droppedCount: roundStatus.filter((s) => s === "dropped").length,
    summaryCount: roundStatus.filter((s) => s === "summary").length,
    rawCount: roundStatus.filter((s) => s === "raw").length,
  });

  // ── Step 3: 一次遍历构建 ModelMessage[] + roundFallbacks ──────
  return await buildResult(rounds, roundStatus, compactionMap, tail);
}

/**
 * 创建 prepareStep 用的步骤内压缩函数。
 *
 * 封装冷却状态和 roundFallbacks（从 prepareInitialMessages 传入）。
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
    lastContextTokens,
  };

  const log = deps.logger.child({ module: "step-compactor" });

  return async (messages: ModelMessage[], steps: StepResult<ToolSet>[]): Promise<ModelMessage[]> => {
    try {
      return await compact(messages, steps, options);
    } catch (error) {
      log.error("compaction.step_compact_failed", { taskId: deps.taskId, step: steps.length, error });
      return messages;
    }
  };
}

// ============================================================================
// 压缩决策
// ============================================================================

/**
 * 决定每轮的压缩状态。
 *
 * 未超阈值 → 全部 raw。
 * 超出 → Phase 1: 从旧到新用 RoundSummary 替换。
 *       → Phase 2: 仍超预算 → 从旧到新丢弃最旧的 summary 轮次。
 *
 * @param rounds         完整轮次列表
 * @param compactionMap  assistant ID → MessageCompaction（含 originalTokens / summaryTokens）
 * @param estimatedTotal 预估的总 token 数
 * @param budget         上下文预算（contextWindow × 0.8）
 * @returns 每轮的状态数组，与 rounds 一一对应
 */
function resolveRoundStatus(
  rounds: IndexedRound[],
  compactionMap: Map<string, MessageCompaction>,
  estimatedTotal: number,
  budget: number,
): RoundStatus[] {
  const status: RoundStatus[] = rounds.map(() => "raw");
  if (estimatedTotal <= budget) return status;

  /** 获取某轮的原始 token 数（优先用 compaction 精确值，fallback 为估算） */
  const getOriginalTokens = (i: number) => {
    const roundCompaction = compactionMap.get(rounds[i].assistant.id);
    return roundCompaction?.originalTokens ?? estimateTokens([rounds[i].user, rounds[i].assistant]);
  };

  /** 剩余待压缩量，每次替换后递减，≤ 0 时停止 */
  let remaining = estimatedTotal - budget;

  // ── Phase 1: 从旧到新用 RoundSummary 逐轮替换 ───────────────
  // 无 compaction 数据的轮次跳过（保持 raw）
  for (let i = 0; i < rounds.length; i++) {
    if (remaining <= 0) break;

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
): Promise<InitialMessagesResult> {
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

      // raw: 完整保留，同时构建 fallback 供 step compactor 动态降级
      case "raw": {
        // 记录该 round 在 ModelMessage[] 中的起始位置
        const start = modelMessages.length;

        // user + assistant 一起转换，保证 tool-call / tool-result 关联正确
        const roundModel = await toModelMessages([sanitizeFileParts(round.user), sanitizeFileParts(round.assistant)]);
        modelMessages.push(...roundModel);

        // 有 RoundSummary 可用 → 构建 fallback（记录位置 + 替换内容 + 节省量）
        // step compactor 在 inputTokens 超阈值时，按 roundFallbacks 顺序（旧→新）逐个替换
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
