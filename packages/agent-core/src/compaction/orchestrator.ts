/**
 * Compaction 编排层
 *
 * prepareInitialMessages — 递进压缩 + 构建 roundFallbacks
 * createStepCompactor — 运行时动态压缩
 */

import { convertToModelMessages, generateId, type ModelMessage, type StepResult, type ToolSet } from "ai";

import type { ZapvolMessage } from "@zapvol/common";

import { BUDGET_RATIO } from "./config";
import { formatRoundSummary } from "./round-summarizer";
import { compact } from "./step-compactor";
import type {
  CompactionDeps,
  GlobalSummary,
  IndexedRound,
  MessageCompaction,
  RoundFallback,
  StepCompactorOptions,
} from "./types";
import { estimateTokens, sanitizeFileParts } from "./utils";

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
 *   covered — 被 GlobalSummary 覆盖（不输出，已合并到全局摘要中）
 */
type RoundStatus = "raw" | "summary" | "covered";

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
 *      Phase 1: 已有 globalSummary 覆盖最旧轮次
 *      Phase 2: 从旧到新用 RoundSummary 替换，直到低于阈值
 *   4. 一次遍历：构建 ModelMessage[] + 记录 roundFallbacks
 *
 * 输出结构: [globalSummary?] + [RoundSummary...] + [raw rounds...] + [Un]
 *
 * @param messages         DB 中的完整消息列表（ZapvolMessage[]）
 * @param compactionMap    assistant message ID → MessageCompaction（含 RoundSummary + token 数）
 * @param deps             压缩依赖（taskId + storage + createModel + contextWindow + compactionModelId）
 * @param lastContextTokens 上一轮末尾的上下文 token 总量（精确值，首轮为 undefined）
 * @param globalSummary    已持久化的全局摘要（覆盖最旧 N 轮，从 task.metadata 读取）
 * @returns initialModelMessages — 发给 LLM 的初始消息
 * @returns initialMessageCount — 前缀中的摘要消息数（step compactor 跳过不处理）
 * @returns roundFallbacks — raw round 的 RoundSummary 降级方案（从旧到新），step compactor 按序消费
 */
export async function prepareInitialMessages(
  messages: ZapvolMessage[],
  compactionMap: Map<string, MessageCompaction>,
  deps: CompactionDeps,
  lastContextTokens?: number,
  globalSummary?: GlobalSummary,
): Promise<InitialMessagesResult> {
  /** 预算：contextWindow 的 80%，超过此值需要压缩 */
  const budget = Math.floor(deps.contextWindow * BUDGET_RATIO);
  /** 所有完整轮次 [R1, R2, ..., Rn-1] + 未配对尾部（通常是新 Un） */
  const { rounds, tail } = splitRoundsAndTail(messages);

  // ── Step 1: 预估总 tokens ─────────────────────────────────────
  const estimatedTotal =
    lastContextTokens != null ? lastContextTokens + estimateTokens(tail) : estimateTokens(messages);

  // ── Step 2: 决定每轮状态 ──────────────────────────────────────
  const roundStatus = resolveRoundStatus(rounds, compactionMap, estimatedTotal, budget, globalSummary);

  // ── Step 3: 一次遍历构建 ModelMessage[] + roundFallbacks ──────
  return await buildResult(rounds, roundStatus, compactionMap, tail, globalSummary);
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

  return async (messages: ModelMessage[], steps: StepResult<ToolSet>[]): Promise<ModelMessage[]> => {
    try {
      return await compact(messages, steps, options);
    } catch {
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
 * 超出 → Phase 1: globalSummary covered → Phase 2: 从旧到新 summary。
 *
 * @param rounds         完整轮次列表
 * @param compactionMap  assistant ID → MessageCompaction（含 originalTokens / summaryTokens）
 * @param estimatedTotal 预估的总 token 数
 * @param budget         上下文预算（contextWindow × 0.8）
 * @param globalSummary  已持久化的全局摘要（可选）
 * @returns 每轮的状态数组，与 rounds 一一对应
 */
function resolveRoundStatus(
  rounds: IndexedRound[],
  compactionMap: Map<string, MessageCompaction>,
  estimatedTotal: number,
  budget: number,
  globalSummary?: GlobalSummary,
): RoundStatus[] {
  const status: RoundStatus[] = rounds.map(() => "raw");
  if (estimatedTotal <= budget) return status;

  /** 获取某轮的原始 token 数（优先用 compaction 精确值，fallback 为估算） */
  const getOriginalTokens = (i: number) => {
    const c = compactionMap.get(rounds[i].assistant.id);
    return c?.originalTokens ?? estimateTokens([rounds[i].user, rounds[i].assistant]);
  };

  /** 剩余待压缩量，每次替换后递减，≤ 0 时停止 */
  let remaining = estimatedTotal - budget;

  // globalSummary 覆盖到哪个轮次（-1 = 无效或不存在）
  const checkpointIdx = globalSummary
    ? rounds.findIndex((r) => r.assistant.id === globalSummary.checkpointMessageId)
    : -1;

  // ── Phase 1: globalSummary 覆盖最旧轮次 ──────────────────────
  // 将 checkpoint 及之前的轮次标记为 covered
  // 节省量 = 被覆盖轮次的原始 tokens 之和 - globalSummary 自身 tokens
  if (checkpointIdx >= 0 && globalSummary) {
    let coveredTokens = 0;
    for (let i = 0; i <= checkpointIdx; i++) {
      status[i] = "covered";
      coveredTokens += getOriginalTokens(i);
    }
    remaining -= Math.max(0, coveredTokens - (globalSummary.tokens ?? estimateTokens(globalSummary.content)));
  }

  // ── Phase 2: 从旧到新用 RoundSummary 逐轮替换 ───────────────
  // 包括 Rn-1（保护由 step compactor 的 roundFallbacks 滑动逻辑实现）
  // 无 compaction 数据的轮次跳过（保持 raw）
  if (remaining > 0) {
    for (let i = checkpointIdx + 1; i < rounds.length; i++) {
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
 *   covered → 跳过
 *   summary → 转为 1 条 summary ModelMessage
 *   raw     → 分段转为 ModelMessage，记录位置 + 构建 fallback
 */
async function buildResult(
  rounds: IndexedRound[],
  roundStatus: RoundStatus[],
  compactionMap: Map<string, MessageCompaction>,
  tail: ZapvolMessage[],
  globalSummary?: GlobalSummary,
): Promise<InitialMessagesResult> {
  /** 最终输出的 ModelMessage 数组，按顺序追加 */
  const modelMessages: ModelMessage[] = [];
  /** raw round 的降级方案（从旧到新），step compactor 按序消费 */
  const roundFallbacks: RoundFallback[] = [];
  /** 前缀中的摘要消息数，step compactor 跳过这些不处理 */
  let summaryCount = 0;

  // ── globalSummary 作为第一条消息（仅当有轮次被 covered 时）──
  if (roundStatus.includes("covered") && globalSummary) {
    modelMessages.push({ role: "user", content: globalSummary.content });
    summaryCount++;
  }

  // ── 遍历每轮，按状态生成对应的 ModelMessage ──────────────────
  for (let i = 0; i < rounds.length; i++) {
    const round = rounds[i];
    const compaction = compactionMap.get(round.assistant.id);

    switch (roundStatus[i]) {
      // covered: 已被 globalSummary 覆盖，不输出任何消息
      case "covered":
        break;

      // summary: Un+An 替换为一条摘要 user message
      case "summary": {
        if (compaction) {
          const text = formatRoundSummary(compaction.roundSummary, compaction.offloadPath);
          const summaryModel = await convertToModelMessages(
            [
              sanitizeFileParts({
                id: generateId(),
                role: "user",
                parts: [{ type: "text", text: `[Round summary]\n${text}` }],
              } as ZapvolMessage),
            ],
            { ignoreIncompleteToolCalls: true },
          );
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
        const roundModel = await convertToModelMessages(
          [sanitizeFileParts(round.user), sanitizeFileParts(round.assistant)],
          { ignoreIncompleteToolCalls: true },
        );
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
    const tailModel = await convertToModelMessages(tail.map(sanitizeFileParts), {
      ignoreIncompleteToolCalls: true,
    });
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
 * 输入: [U1, A1, U2, A2, U3]
 * 输出: {
 *   rounds: [{ user: U1, assistant: A1, userIdx: 0, assistantIdx: 1 },
 *            { user: U2, assistant: A2, userIdx: 2, assistantIdx: 3 }],
 *   tail: [U3]  ← 未配对（通常是新 user message）
 * }
 */
function splitRoundsAndTail(messages: ZapvolMessage[]): { rounds: IndexedRound[]; tail: ZapvolMessage[] } {
  const rounds: IndexedRound[] = [];
  let pendingUser: { msg: ZapvolMessage; idx: number } | null = null;

  for (let i = 0; i < messages.length; i++) {
    const msg = messages[i];
    if (msg.role === "user") {
      pendingUser = { msg, idx: i };
    } else if (msg.role === "assistant" && pendingUser) {
      rounds.push({
        user: pendingUser.msg,
        assistant: msg,
        userIdx: pendingUser.idx,
        assistantIdx: i,
      });
      pendingUser = null;
    }
  }

  const lastPairedIdx =
    rounds.length > 0 ? Math.max(rounds[rounds.length - 1].userIdx, rounds[rounds.length - 1].assistantIdx) : -1;
  const tail = messages.slice(lastPairedIdx + 1);

  return { rounds, tail };
}
