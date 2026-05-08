/**
 * Compaction 编排层
 *
 * prepareInitialMessages — 递进压缩 + 构建 roundReplacements
 * createStepCompactor — 运行时动态压缩
 *
 * **UIMessage 是回放正典形态**：DB 读出来即 UIMessage（ZapvolMessage），buildResult
 * 内部全程在 UIMessage 上做 round-status 分流 + tool/stage 还原 + Round 替换池构建，
 * 最末端一次 toModelMessages 转成 AI SDK 入口形态。这样 Ct/Cs/Cr 三层都共享 UIMessage
 * 处理路径，跨轮 byte-identity 是结构性保证（同一个 buildRoundSummaryUI helper 输出）。
 */

import { generateId, type ModelMessage, type UIMessage } from "ai";

import type { ZapvolMessage } from "@zapvol/common";

import type { CompactionCheckpoint } from "../types";
import { computeBudget } from "./budget";
import { TAIL_CEILING_RATIO } from "./config";
import { offloadUserInput } from "./offload";
import { formatRoundSummary } from "./round-precompact";
import { isRoundProtected } from "./tiers/round";
import { applyStageRestorationSingleRound } from "./tiers/segment";
import { applyToolRestoration } from "./tiers/tool";
import type { CompactionDeps, IndexedRound, MessageCompaction, RoundReplacement } from "./types";
import { frameworkSummaryPreamble, wrapTaskReminder } from "./utils/format";
import { estimateTokens, sanitizeFileParts, toModelMessages } from "./utils/messages";

/** Zero-value checkpoint — used when no previous checkpoint is provided. */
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
  /** 前缀中已 summary 的 round 数（round 计数；UIMessage 数 = `× ROUND_UI_SPAN`）。*/
  summarizedRoundCount: number;
  /** raw round 的 Cr precompute 池（从旧到新），step compactor 按预算压力按序激活 */
  roundReplacements: RoundReplacement[];
  /**
   * Setup（round 入口准备阶段）决策的 round 压缩分区（从最旧开始连续计数）。
   *
   * 由 `prepareInitialMessages` 在第一次 LLM 调用之前一次性产出；写入后即不可变，与
   * `initialModelMessages` 同寿命。runtime（step compactor）的增量决策追加在此之上。
   *
   * 跨轮次持久化用途：finalizeRound 将此值与 runtime roundCompaction.appliedCount 合并写入
   * TaskMetadata.compactedRounds，与 lastStepTotalTokens 配对描述"上一轮末的压缩边界"。
   */
  setupCompactedRounds: { summarized: number; dropped: number };
}

/**
 * 每轮状态:
 *   raw     — 原始消息，完整保留（Un + An 所有 steps）
 *   summary — 保留 raw Un，An 替换为 assistant-role summary（占 2 UIMessage，U/A 交替）
 *   dropped — 直接丢弃（最旧的摘要轮次，tokens 仍不够时移除整 round）
 */
type RoundStatus = "raw" | "summary" | "dropped";

// ============================================================================
// 公开 API
// ============================================================================

/**
 * 准备 agent 初始消息（三层压缩决策 + 前置还原一次性完成）。
 *
 * 输出结构：[RoundSummary 前缀] + [raw rounds（含 inline stage summary）] + [Un]。
 * 全程在 UIMessage 层累积，末端唯一一次 toModelMessages。
 *
 * @param messages
 * @param compactionMap
 * @param deps
 * @param checkpoint  上一轮末的压缩快照（lastStepTotalTokens + 三层压缩 index）。省略 = 首轮。
 */
export async function prepareInitialMessages(
  messages: ZapvolMessage[],
  compactionMap: Map<string, MessageCompaction>,
  deps: CompactionDeps,
  checkpoint?: CompactionCheckpoint,
): Promise<InitialMessagesResult> {
  const { lastStepTotalTokens, compactedRounds, compactedToolIds, compactedStageIds } = checkpoint ?? EMPTY_CHECKPOINT;
  const log = deps.logger.child({ module: "compaction-orchestrator" });

  /** 预算上下文：trigger 用 budget；computeRoundStatuses 内部 stop 用 target */
  const { wEff, budget, target } = computeBudget(deps);
  /** 所有完整轮次 [R1, R2, ..., Rn-1] + 未配对尾部（通常是新 Un） */
  const { rounds, tail } = splitRoundsAndTail(messages);

  // ── Step 0: 尾部超大用户输入转文件 ───────────────────────────
  // round 降级只能作用于已配对的 round；新 Un 在 tailMsg 里无保护。若用户一次粘贴巨量文本
  // 直接让 tailMsg 穿顶。把超过 `budget × TAIL_CEILING_RATIO` 的 text part 写入沙箱文件、
  // 用占位符替换 —— 模型按需 read_file 取回，与工具输出 offload 的语义一致。
  const tailBudget = Math.floor(budget * TAIL_CEILING_RATIO);
  const tailMsg = await sanitizeOversizeTail(tail, deps, tailBudget);

  // ── Step 1: 预估总 tokens ─────────────────────────────────────
  // lastStepTotalTokens 是上一轮末 LLM 实测的精确值，反映"当时的压缩态"。
  // compactedRounds 描述该压缩态（最旧 N 个 round 的 summary/dropped 分区），
  // 据此对齐本轮初始状态，保证 inputTokens 的语义与初始 roundStatus 一致。
  const inputTokens =
    lastStepTotalTokens != null ? lastStepTotalTokens + estimateTokens(tailMsg) : estimateTokens(messages);

  // ── Step 2: 决定每轮状态 + 汇总分区 ──────────────────────────
  // trigger 用 budget；内部循环 stop 用 target（hysteresis）。tally 同步产出 ——
  // 调用方无需再 filter 计数，summary/dropped 计数权威源单一在 computeRoundStatuses 内
  const { status: roundStatus, tally: setupCompactedRounds } = computeRoundStatuses(
    rounds,
    compactionMap,
    inputTokens,
    budget,
    target,
    compactedRounds,
  );

  const needsCompaction = inputTokens > budget;
  log.info("compaction.initial_decision", {
    taskId: deps.taskId,
    rounds: rounds.length,
    tailMessages: tailMsg.length,
    inputTokens,
    budget,
    target,
    wEff,
    contextWindow: deps.contextWindow,
    needsCompaction,
    prevCompactedRounds: compactedRounds,
    prevCompactedToolIds: compactedToolIds.length,
    prevCompactedStageIds: compactedStageIds.length,
    ...setupCompactedRounds,
    rawCount: rounds.length - setupCompactedRounds.summarized - setupCompactedRounds.dropped,
  });

  // ── Step 3: 一次遍历在 UIMessage 层累积 + 构建 roundReplacements，末端 toModelMessages ──
  // 对每个 raw round 在此内部做 tool/stage 前置还原 — 保证 fallback 的 start/length
  // 反映还原后布局，不会出现 post-process 调整带来的位置失配。
  const prevToolIdSet = compactedToolIds.length > 0 ? new Set(compactedToolIds) : undefined;
  const prevStageIdSet = compactedStageIds.length > 0 ? new Set(compactedStageIds) : undefined;
  const built = await buildResult(
    rounds,
    roundStatus,
    setupCompactedRounds.summarized,
    compactionMap,
    tailMsg,
    deps,
    prevToolIdSet,
    prevStageIdSet,
  );
  return { ...built, setupCompactedRounds };
}

// ============================================================================
// 压缩决策
// ============================================================================

/**
 * 决定每轮的压缩状态 + 汇总 summary/dropped 分区计数。
 *
 * 两阶段：
 *   1. `restoreFromCheckpoint` —— 按 prevCompactedRounds 还原上一轮末的 dropped/summary 分区
 *   2. `applyCompressionPolicy` —— 超阈值时叠加本轮新增的递进压缩（Phase 1 hysteresis + Phase 2 兜底）
 *
 * tally 与 status 同时产出 —— 调用方无需再 filter 计数（避免双重遍历 + 单一权威源）。
 */
function computeRoundStatuses(
  rounds: IndexedRound[],
  compactionMap: Map<string, MessageCompaction>,
  inputTokens: number,
  budget: number,
  target: number,
  prevCompactedRounds: { summarized: number; dropped: number } = { summarized: 0, dropped: 0 },
): { status: RoundStatus[]; tally: { summarized: number; dropped: number } } {
  let status = restoreFromCheckpoint(rounds, compactionMap, prevCompactedRounds);
  // Trigger 用 budget（"超过即触发"）；hysteresis 在 applyCompressionPolicy 内压到 target
  if (inputTokens > budget) {
    status = applyCompressionPolicy(status, rounds, compactionMap, inputTokens, budget, target);
  }
  return { status, tally: tallyStatus(status) };
}

/**
 * 阶段 A —— 按 prevCompactedRounds 还原上一轮末的 dropped/summary 分区。
 *
 * "前 K 个 compactable"语义而非位置：容忍中间无 compaction 的 gap，跳过的 round 保持 raw。
 */
function restoreFromCheckpoint(
  rounds: IndexedRound[],
  compactionMap: Map<string, MessageCompaction>,
  prev: { summarized: number; dropped: number },
): RoundStatus[] {
  const status: RoundStatus[] = rounds.map(() => "raw");
  const totalToRestore = prev.dropped + prev.summarized;
  let numDropped = 0;
  let numSummarized = 0;
  for (let i = 0; i < rounds.length && numDropped + numSummarized < totalToRestore; i++) {
    const compaction = compactionMap.get(rounds[i].assistant.id);
    if (!compaction?.summaryTokens) continue;
    if (numDropped < prev.dropped) {
      status[i] = "dropped";
      numDropped++;
    } else {
      status[i] = "summary";
      numSummarized++;
    }
  }
  return status;
}

/**
 * 阶段 B —— 超阈值时的递进压缩。返回新数组，不修改入参。
 *
 *   Phase 1: raw → summary 从旧到新替换（hysteresis 压到 target）
 *   Phase 2: 仍超 → summary → dropped 从旧到新（兜底到 budget；drop 不强求 target）
 *
 * 候选保护：最新 K_RECENT_ROUNDS_RAW 个已结束 round 不进 Cr（agent 推理依赖近期上下文）。
 * 两个 phase 均跳过保护轮次；共享 `isRoundProtected` helper 防与 buildResult 漂移。
 */
function applyCompressionPolicy(
  initialStatus: RoundStatus[],
  rounds: IndexedRound[],
  compactionMap: Map<string, MessageCompaction>,
  inputTokens: number,
  budget: number,
  target: number,
): RoundStatus[] {
  const status = [...initialStatus];

  /** 获取某轮的原始 token 数（优先用 compaction 精确值，fallback 为估算） */
  const getOriginalTokens = (i: number) => {
    const c = compactionMap.get(rounds[i].assistant.id);
    return c?.originalTokens ?? estimateTokens([rounds[i].user, rounds[i].assistant]);
  };
  const isProtected = (i: number) => isRoundProtected(i, rounds.length);

  // ── Phase 1: raw → summary（hysteresis 到 target）────────
  let remaining = inputTokens - target;
  for (let i = 0; i < rounds.length; i++) {
    if (remaining <= 0) break;
    if (status[i] !== "raw") continue;
    if (isProtected(i)) continue;
    const c = compactionMap.get(rounds[i].assistant.id);
    if (!c?.summaryTokens) continue;
    const reduction = getOriginalTokens(i) - c.summaryTokens;
    if (reduction > 0) {
      status[i] = "summary";
      remaining -= reduction;
    }
  }

  // ── Phase 2: summary → dropped（兜底到 budget；drop 是底线，到 budget 即放行）────
  // 换算：currentSize = target + remaining；remainingToBudget = currentSize - budget
  let remainingToBudget = remaining - (budget - target);
  for (let i = 0; i < rounds.length; i++) {
    if (remainingToBudget <= 0) break;
    if (status[i] !== "summary") continue;
    if (isProtected(i)) continue;
    const c = compactionMap.get(rounds[i].assistant.id);
    if (!c?.summaryTokens) continue;
    status[i] = "dropped";
    remainingToBudget -= c.summaryTokens;
  }

  return status;
}

/** 单次遍历汇总 status 数组的 summary/dropped 分区计数 */
function tallyStatus(status: RoundStatus[]): { summarized: number; dropped: number } {
  let summarized = 0;
  let dropped = 0;
  for (const s of status) {
    if (s === "summary") summarized++;
    else if (s === "dropped") dropped++;
  }
  return { summarized, dropped };
}

// ============================================================================
// 构建结果
// ============================================================================

/** 包成 <task_reminder> 标记 framework-injected 摘要；filterExistingSummaries 据此识别避免再摘要。*/
function wrapRoundSummary(text: string): string {
  return wrapTaskReminder(`${frameworkSummaryPreamble({ kind: "round" })}\n\n${text}`);
}

/**
 * 构造 Cr summary UIMessage（assistant-role）。
 *
 * `case "summary"` emit 与 `RoundReplacement.assistantSummary` 共用此 helper —— 同输入
 * 产出结构性相等的 UIMessage（除 `id`），跨轮次字节相等的根本保障。
 *
 * 选 assistant-role 让 raw user 与 summary 严格 U/A 交替（避免 mergeConsecutiveSameRole），
 * 同时与 Cs stage summary 内联 assistant.parts 形态对齐；内容（results / fileChanges /
 * facts / keyDecisions）本就是 assistant 视角的产出。
 *
 * 导出仅供测试；生产经 buildResult，不变量见 cross-loop-byte-identity 测试。
 */
export function buildRoundSummary(compaction: MessageCompaction): UIMessage {
  const text = formatRoundSummary(compaction.roundSummary, compaction.offloadPath);
  return {
    id: generateId(),
    role: "assistant",
    parts: [{ type: "text", text: wrapRoundSummary(text) }],
  } as UIMessage;
}

/**
 * 按 roundStatus 在 UIMessage 层遍历构建消息 + roundReplacements 池，末端 toModelMessages。
 *
 * 关键不变量：被处理的 round 恒占 ROUND_UI_SPAN 条（dropped 除外）→ roundStart 跨 round 语义一致。
 *
 * `summarizedCount` 由 computeRoundStatuses 的 tally 直接传入，与本函数 emit 的 summary 行
 * 1:1 对齐 —— 由 invariant `status === "summary" ⇒ compaction 非空` 保证（见下方 case 内的兜底）。
 */
async function buildResult(
  rounds: IndexedRound[],
  roundStatus: RoundStatus[],
  summarizedCount: number,
  compactionMap: Map<string, MessageCompaction>,
  tail: ZapvolMessage[],
  deps: CompactionDeps,
  prevCompactedToolIds: ReadonlySet<string> | undefined,
  prevCompactedStageIds: ReadonlySet<string> | undefined,
): Promise<Omit<InitialMessagesResult, "setupCompactedRounds">> {
  /** UIMessage 累加器（最末端转 ModelMessage[]）*/
  const uiMessages: UIMessage[] = [];
  /** raw round 的 Cr 候选池（从旧到新），step compactor 按序激活 */
  const roundReplacements: RoundReplacement[] = [];

  // ── 遍历每轮，按状态生成对应的 UIMessage ─────────────────────
  for (let i = 0; i < rounds.length; i++) {
    const round = rounds[i];
    const compaction = compactionMap.get(round.assistant.id);

    switch (roundStatus[i]) {
      // dropped: 直接丢弃，不输出任何消息（U 和 A 都不进 prefix）
      case "dropped":
        break;

      // summary: 保留 raw U_n + A summary（占 ROUND_UI_SPAN 条；与 raw case 等长，roundStart 跨 round 一致）。
      // computeRoundStatuses 仅在 compaction 非空时才设 status="summary"，此处 throw 兜住该 invariant
      case "summary": {
        if (!compaction) {
          throw new Error(
            `invariant violated: round ${i} status="summary" but no compaction for assistant ${round.assistant.id}`,
          );
        }
        uiMessages.push(round.user as UIMessage);
        uiMessages.push(buildRoundSummary(compaction));
        break;
      }

      // raw: 完整保留 user+assistant，做 tool/stage 前置还原；为可压缩 round 准备 RoundReplacement
      case "raw": {
        // 记录该 round 在 UIMessage[] 中的起始位置（user UIMessage 的索引）
        const roundStart = uiMessages.length;

        // Per-round 前置还原：按 Rn 末 index 套用 tool / stage 缓存（UIMessage in/out）
        // round 在 UIMessage 层永远是 2 条（user + assistant），还原过程不增减消息数 —— 仅
        // 修改 assistant.parts 内的 tool 部件 / 插入 stage summary text part
        const restoredRound = await restorePrevCompactions(
          [round.user as UIMessage, round.assistant as UIMessage],
          prevCompactedToolIds,
          prevCompactedStageIds,
          deps,
        );
        uiMessages.push(...restoredRound); // 恒推入 2 条 UIMessage

        // 有 RoundSummary 可用且 round 未被 K_RECENT 保护 → push RoundReplacement。
        // tokenReduction = (assistant tokens) - summaryTokens —— 应用替换时 raw user 保留，
        // 仅 raw assistant 被 summary 取代。从 originalTokens（含 U+A）中减去 user 的份额，
        // 避免高估节省导致 Cr 提前停（fall-through 到 D-tier）。
        if (compaction?.summaryTokens && !isRoundProtected(i, rounds.length)) {
          const originalTokens = compaction.originalTokens ?? estimateTokens([round.user, round.assistant]);
          const userTokens = estimateTokens(round.user);
          const tokenReduction = Math.max(0, originalTokens - userTokens - compaction.summaryTokens);
          roundReplacements.push({
            roundIndex: i,
            roundStart,
            assistantSummary: buildRoundSummary(compaction),
            tokenReduction,
          });
        }
        break;
      }
    }
  }

  // tail：未配对尾部（通常是新 Un）；sanitizeFileParts 处理大文件附件
  for (const tailMsg of tail) {
    uiMessages.push(sanitizeFileParts(tailMsg) as UIMessage);
  }

  const modelMessages = await toModelMessages(uiMessages);

  return { initialModelMessages: modelMessages, summarizedRoundCount: summarizedCount, roundReplacements };
}

// ============================================================================
// 跨轮次前置还原（Rn 末 index → 还原后的 UIMessage）
// ============================================================================

/**
 * 对单个 round 的 (user, assistant) 做 tool/stage 前置还原。
 *
 * 仅修改 assistant.parts（tool part 替换 / 插入 stage summary text part），不增减消息数 ——
 * buildResult 里 roundStart 天然正确。Index（compactedToolIds / compactedStageIds）决定哪些
 * 条目还原，Cache（.compact.json / .stage.json）是数据源；index 未记录即使有 cache 也不还原。
 *
 * 与 step-compactor.replayAll 共用 applyToolRestoration / applyStageRestorationSingleRound——
 * 同 helper 同输入 → byte-identical 输出（保 prompt cache）。
 */
async function restorePrevCompactions(
  roundUIMessages: UIMessage[],
  prevCompactedToolIds: ReadonlySet<string> | undefined,
  prevCompactedStageIds: ReadonlySet<string> | undefined,
  deps: CompactionDeps,
): Promise<UIMessage[]> {
  const hasTools = prevCompactedToolIds && prevCompactedToolIds.size > 0;
  const hasStages = prevCompactedStageIds && prevCompactedStageIds.size > 0;
  if (!hasTools && !hasStages) return roundUIMessages;

  let uiMessages = roundUIMessages;
  if (hasTools) uiMessages = await applyToolRestoration(uiMessages, prevCompactedToolIds, deps);
  if (hasStages) uiMessages = await applyStageRestorationSingleRound(uiMessages, prevCompactedStageIds, deps);
  return uiMessages;
}

// ============================================================================
// 消息解析（拆分轮次 + 尾部）
// ============================================================================

/**
 * 拆分为完整轮次 + 未配对尾部。
 *
 * 标准：[U1, A1, U2, A2, U3] → rounds=[{U1,A1}, {U2,A2}], tail=[U3]
 * 连发 user（HITL 追加）：[U1, U2, A1, U3] → rounds=[{U1∪U2, A1}], tail=[U3]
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

// ============================================================================
// 超大尾部 user 输入转文件（prepareInitialMessages 预检）
// ============================================================================

/**
 * 将 tail 中超过 `tailBudget` 的单条 text part 写入沙箱、替换为占位符。
 *
 * tail 不在 round 内，Tier Cr 无法作用；用户一次粘贴百万级字符必穿顶。单 part 不超阈值
 * 不动（避免打碎用户的多条小消息）。写入失败保留原文，让后续 tier 仍有机会。
 */
async function sanitizeOversizeTail(
  tail: ZapvolMessage[],
  deps: CompactionDeps,
  tailBudget: number,
): Promise<ZapvolMessage[]> {
  if (tail.length === 0) return tail;
  if (estimateTokens(tail) <= tailBudget) return tail;

  const log = deps.logger.child({ module: "compaction-orchestrator" });
  const result: ZapvolMessage[] = [];

  for (const msg of tail) {
    if (msg.role !== "user" || !Array.isArray(msg.parts)) {
      result.push(msg);
      continue;
    }

    let changed = false;
    const newParts = await Promise.all(
      msg.parts.map(async (part, partIdx) => {
        if (part.type !== "text") return part;
        const tokens = estimateTokens(part.text);
        if (tokens <= tailBudget) return part;

        const partKey = `${msg.id}-${partIdx}`;
        const filePath = await offloadUserInput(deps, partKey, part.text);
        if (!filePath) return part; // 落盘失败：保留原文，不中断

        log.info("compaction.tail_text_offloaded", {
          taskId: deps.taskId,
          partKey,
          tokens,
          tailCeiling: tailBudget,
          filePath,
        });
        changed = true;
        return {
          type: "text" as const,
          text: `[User input offloaded to sandbox file due to size (~${tokens} tokens). Read via: read_file path="${filePath}"]`,
        };
      }),
    );

    result.push(changed ? ({ ...msg, parts: newParts } as ZapvolMessage) : msg);
  }

  return result;
}
