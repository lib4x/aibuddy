/**
 * Compaction 编排层
 *
 * prepareInitialMessages — 递进压缩 + 构建 crCandidates
 * createStepCompactor — 运行时动态压缩
 *
 * **UIMessage 是回放正典形态**：DB 读出来即 UIMessage（ZapvolMessage），buildResult
 * 内部全程在 UIMessage 上做 round-status 分流 + tool/stage 还原 + Cr candidate 构建，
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
import type { CompactionDeps, CrCandidate, IndexedRound, MessageCompaction } from "./types";
import { countTokens, frameworkSummaryPreamble, sanitizeFileParts, toModelMessages, wrapSystemReminder } from "./utils";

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
  summarizedRoundCount: number;
  /** raw round 的 Cr 候选池（从旧到新），step compactor 按预算压力按序激活 */
  crCandidates: CrCandidate[];
  /**
   * Setup（round 入口准备阶段）决策的 round 压缩分区（从最旧开始连续计数）。
   *
   * 由 `prepareInitialMessages` 在第一次 LLM 调用之前一次性产出；写入后即不可变，与
   * `initialModelMessages` 同寿命。runtime（step compactor）的增量决策追加在此之上。
   *
   * 跨轮次持久化用途：finalizeRound 将此值与 runtime appliedCrCount 合并写入
   * TaskMetadata.compactedRounds，与 lastStepTotalTokens 配对描述"上一轮末的压缩边界"。
   *
   * 注：字段早期叫 `planCompactedRounds`，"plan" 与 agent 域内"任务规划"重名易混淆，
   * 改名 `setupCompactedRounds`。
   */
  setupCompactedRounds: { summarized: number; dropped: number };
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
 *   1. 预估总 tokens（精确值 checkpoint.lastStepTotalTokens + 新 user 消息估算）
 *   2. 按 priorCompactedRounds 初始化 roundStatus（round 层继承 Rn 末边界）
 *   3. 未超阈值 → 维持初始态；超出 → phase 1/2 增量压缩
 *   4. buildResult 一次遍历：
 *      - summary/dropped round → 直接输出（或跳过）
 *      - raw round → 内部调用 restorePriorCompactionsUI（tool + stage 层前置还原）
 *                  → 基于还原后长度构建 CrCandidate（startUI 位置天然正确）
 *   5. 整个 buildResult 全程在 UIMessage 上累积；唯一一次 toModelMessages 在末端
 *
 * 输出结构: [RoundSummary...前缀] + [raw rounds（可能含内嵌 stage summary）...] + [Un]
 *
 * @param messages       DB 中的完整消息列表（ZapvolMessage[]）
 * @param compactionMap  assistant message ID → MessageCompaction（含 RoundSummary + token 数）
 * @param deps           压缩依赖（taskId + storage + createModel + contextWindow + compactionModelId）
 * @param checkpoint     上一轮末的压缩快照（lastStepTotalTokens + 三层压缩 index）。省略时视为首轮。
 * @returns initialModelMessages — 发给 LLM 的初始消息（UIMessage→ModelMessage 唯一边界转换；状态 ≡ Rn 末）
 * @returns summarizedRoundCount  — 前缀中的 round 摘要消息数（step compactor 跳过不处理）
 * @returns crCandidates          — raw round 的 Cr 候选池（startUI/lengthUI 反映还原后 UIMessage 布局）
 * @returns setupCompactedRounds  — round 入口准备阶段决策的 round 压缩分区（finalizeRound 持久化用）
 */
export async function prepareInitialMessages(
  messages: ZapvolMessage[],
  compactionMap: Map<string, MessageCompaction>,
  deps: CompactionDeps,
  checkpoint?: CompactionCheckpoint,
): Promise<InitialMessagesResult> {
  const { lastStepTotalTokens, compactedRounds, compactedToolIds, compactedStageIds } = checkpoint ?? EMPTY_CHECKPOINT;
  const log = deps.logger.child({ module: "compaction-orchestrator" });

  /** 预算上下文（状态机 §1.3）：trigger 用 budget；resolveRoundStatus 内部 stop 用 target */
  const { wEff, budget, target } = computeBudget(deps);
  /** 所有完整轮次 [R1, R2, ..., Rn-1] + 未配对尾部（通常是新 Un） */
  const { rounds, tail: rawTail } = splitRoundsAndTail(messages);

  // ── Step 0: 尾部超大用户输入转文件 ───────────────────────────
  // round 降级只能作用于已配对的 round；新 Un 在 tail 里无保护。若用户一次粘贴巨量文本
  // 直接让 tail 穿顶。把超过 `budget × TAIL_CEILING_RATIO` 的 text part 写入沙箱文件、
  // 用占位符替换 —— 模型按需 read_file 取回，与工具输出 offload 的语义一致。
  const tailCeiling = Math.floor(budget * TAIL_CEILING_RATIO);
  const tail = await sanitizeOversizeTail(rawTail, deps, tailCeiling);

  // ── Step 1: 预估总 tokens ─────────────────────────────────────
  // lastStepTotalTokens 是上一轮末 LLM 实测的精确值，反映"当时的压缩态"。
  // compactedRounds 描述该压缩态（最旧 N 个 round 的 summary/dropped 分区），
  // 据此对齐本轮初始状态，保证 estimatedTotal 的语义与初始 roundStatus 一致。
  const estimatedTotal = lastStepTotalTokens != null ? lastStepTotalTokens + countTokens(tail) : countTokens(messages);

  // ── Step 2: 决定每轮状态 ──────────────────────────────────────
  // trigger 用 budget；内部循环 stop 用 target（hysteresis，状态机 §1.3）
  const roundStatus = resolveRoundStatus(rounds, compactionMap, estimatedTotal, budget, target, compactedRounds);

  const setupCompactedRounds = {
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
    target,
    wEff,
    contextWindow: deps.contextWindow,
    needsCompaction,
    priorCompactedRounds: compactedRounds,
    priorCompactedToolIds: compactedToolIds.length,
    priorCompactedStageIds: compactedStageIds.length,
    ...setupCompactedRounds,
    rawCount: roundStatus.filter((s) => s === "raw").length,
  });

  // ── Step 3: 一次遍历在 UIMessage 层累积 + 构建 crCandidates，末端 toModelMessages ──
  // 对每个 raw round 在此内部做 tool/stage 前置还原 — 保证 fallback 的 start/length
  // 反映还原后布局，不会出现 post-process 调整带来的位置失配。
  const priorToolIdSet = compactedToolIds.length > 0 ? new Set(compactedToolIds) : undefined;
  const priorStageIdSet = compactedStageIds.length > 0 ? new Set(compactedStageIds) : undefined;
  const built = await buildResult(rounds, roundStatus, compactionMap, tail, deps, priorToolIdSet, priorStageIdSet);
  return { ...built, setupCompactedRounds };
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
 * @param budget               触发压缩阈值（estimatedTotal > budget 才进入压缩）
 * @param target               hysteresis 停止阈值（< budget；压缩到 ≤ target 才停）
 * @param priorCompactedRounds 上一轮末的 round 压缩分区 { summarized, dropped }，默认全 0
 * @returns 每轮的状态数组，与 rounds 一一对应
 */
function resolveRoundStatus(
  rounds: IndexedRound[],
  compactionMap: Map<string, MessageCompaction>,
  estimatedTotal: number,
  budget: number,
  target: number,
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

  // Trigger 用 budget（"超过即触发"，状态机 §1.3）
  if (estimatedTotal <= budget) return status;

  /** 获取某轮的原始 token 数（优先用 compaction 精确值，fallback 为估算） */
  const getOriginalTokens = (i: number) => {
    const roundCompaction = compactionMap.get(rounds[i].assistant.id);
    return roundCompaction?.originalTokens ?? countTokens([rounds[i].user, rounds[i].assistant]);
  };

  /**
   * 状态机 §8.4.4.2 候选保护：
   *   - 最新 K_RECENT_ROUNDS_RAW 个已结束 round 不进 Cr 候选（agent 推理依赖近期上下文）
   *   - 当前 in-progress round 由 splitRoundsAndTail 自动剔除（在 tail 中，不进 rounds[]）
   *
   * 注意：仅作用于**新增**summary 决策；priorCompactedRounds 已 summary 的状态保留不变。
   * 共享 helper（与 buildResult 同源）防止两处保护逻辑漂移。
   */
  const isProtected = (i: number) => isRoundProtected(i, rounds.length);

  /** 剩余待压缩量（压到 target 而非 budget——hysteresis），每次替换后递减，≤ 0 时停止 */
  let remaining = estimatedTotal - target;

  // ── Phase 1: 从旧到新用 RoundSummary 逐轮替换（跳过保护轮次）───
  for (let i = 0; i < rounds.length; i++) {
    if (remaining <= 0) break;
    if (status[i] !== "raw") continue;
    if (isProtected(i)) continue; // 状态机 §8.4.4.2 保护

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
  // 注意：drop 也受保护规则约束 —— 最新 K 不 drop（推理链不可丢）
  //
  // **状态机 §1.3 / §8.4.5**：drop 检查用 `budget` 而非 `target`（drop 是最后一道，
  // 到 budget 即放行；不强求 target，避免 drop 过头）。
  // remaining 当前是相对 target 的剩余量；要换算成相对 budget 的剩余：
  //   currentSize = target + remaining（Phase 1 后的当前估算大小）
  //   remainingToBudget = currentSize - budget = remaining - (budget - target)
  let remainingToBudget = remaining - (budget - target);
  if (remainingToBudget > 0) {
    for (let i = 0; i < rounds.length; i++) {
      if (remainingToBudget <= 0) break;
      if (status[i] !== "summary") continue;
      if (isProtected(i)) continue; // 最新 K 不 drop

      const compaction = compactionMap.get(rounds[i].assistant.id);
      if (!compaction?.summaryTokens) continue;

      status[i] = "dropped";
      remainingToBudget -= compaction.summaryTokens;
    }
  }

  return status;
}

// ============================================================================
// 构建结果
// ============================================================================

/**
 * 把 formatRoundSummary 的文本用 <system-reminder> 标签包起来，告诉模型这是
 * framework-injected 的历史轮次摘要、不是用户新请求。filterExistingSummaries 据此
 * 识别并跳过"对摘要再摘要"。
 */
function wrapRoundSummary(text: string): string {
  return wrapSystemReminder(`${frameworkSummaryPreamble({ kind: "round" })}\n\n${text}`);
}

/**
 * Cr 摘要 UIMessage 唯一构造点（status="summary" 与 CrCandidate.summaryUI 共用）。
 *
 * 把 RoundSummary 的内容序列化 + system-reminder 包裹 + 包成 user-role UIMessage
 * （单 text part）。返回纯 UIMessage —— `toModelMessages` 在调用方的最末端做。
 *
 * 跨轮次字节相等的根本保障：`case "summary"` emit 与 `applyCrCandidates` splice 的
 * 内容来自同一函数 → UIMessage 形态结构性相等（除 generateId 产生的 `id` 字段），
 * 后续 toModelMessages + mergeConsecutiveSameRole 也将产生同字节 wire 输出。
 *
 * 导出仅供测试；生产代码通过 buildResult / 测试通过 cross-loop-byte-identity 验证不变量。
 */
export function buildRoundSummaryUI(compaction: MessageCompaction): UIMessage {
  const text = formatRoundSummary(compaction.roundSummary, compaction.offloadPath);
  return sanitizeFileParts({
    id: generateId(),
    role: "user",
    parts: [{ type: "text", text: wrapRoundSummary(text) }],
  } as ZapvolMessage) as UIMessage;
}

/**
 * 根据 roundStatus 在 UIMessage 层一次遍历累积 + 构建 crCandidates，最末端 toModelMessages。
 *
 * 对每轮：
 *   dropped → 跳过（直接丢弃）
 *   summary → 通过 buildRoundSummaryUI 产出 1 条 user-role UIMessage 推入累加器
 *   raw     → 把 (user, assistant) 经 tool/stage 前置还原后追加；为符合条件的轮 push CrCandidate
 *
 * 末端：`uiMessages.push(...tail)` 后 `await toModelMessages(uiMessages)` 得到 initialModelMessages。
 * 整个 buildResult 内 toModelMessages 仅这一次。
 */
async function buildResult(
  rounds: IndexedRound[],
  roundStatus: RoundStatus[],
  compactionMap: Map<string, MessageCompaction>,
  tail: ZapvolMessage[],
  deps: CompactionDeps,
  priorCompactedToolIds: ReadonlySet<string> | undefined,
  priorCompactedStageIds: ReadonlySet<string> | undefined,
): Promise<Omit<InitialMessagesResult, "setupCompactedRounds">> {
  /** UIMessage 累加器（最末端转 ModelMessage[]）*/
  const uiMessages: UIMessage[] = [];
  /** raw round 的 Cr 候选池（从旧到新），step compactor 按序激活 */
  const crCandidates: CrCandidate[] = [];
  /** 前缀中的摘要消息数，step compactor 跳过这些不处理 */
  let summaryCount = 0;

  // ── 遍历每轮，按状态生成对应的 UIMessage ─────────────────────
  for (let i = 0; i < rounds.length; i++) {
    const round = rounds[i];
    const compaction = compactionMap.get(round.assistant.id);

    switch (roundStatus[i]) {
      // dropped: 直接丢弃，不输出任何消息
      case "dropped":
        break;

      // summary: Un+An 替换为一条摘要 user UIMessage
      case "summary": {
        if (compaction) {
          uiMessages.push(buildRoundSummaryUI(compaction));
          summaryCount++;
        }
        break;
      }

      // raw: 完整保留 user+assistant，做 tool/stage 前置还原；为可压缩 round 准备 Cr candidate
      case "raw": {
        // 记录该 round 在 UIMessage[] 中的起始位置（user UIMessage 的索引）
        const startUI = uiMessages.length;

        // Per-round 前置还原：按 Rn 末 index 套用 tool / stage 缓存（UIMessage in/out）
        // round 在 UIMessage 层永远是 2 条（user + assistant），还原过程不增减消息数 —— 仅
        // 修改 assistant.parts 内的 tool 部件 / 插入 stage summary text part
        const restoredPair = await restorePriorCompactionsUI(
          [round.user as UIMessage, round.assistant as UIMessage],
          priorCompactedToolIds,
          priorCompactedStageIds,
          deps,
        );
        uiMessages.push(...restoredPair); // 恒推入 2 条 UIMessage

        // 有 RoundSummary 可用且 round 未被 K_RECENT 保护 → push Cr candidate
        // tokenReduction 以 pre-restoration originalTokens 估算；stage 还原可能让 round 实际
        // 更小，节省量略偏高 —— 安全方向（过压而非过松）。状态机 §8.4.4.2。
        // 共享 isRoundProtected helper（与 resolveRoundStatus 同源）防止双写漂移。
        if (compaction?.summaryTokens && !isRoundProtected(i, rounds.length)) {
          const originalTokens = compaction.originalTokens ?? countTokens([round.user, round.assistant]);
          crCandidates.push({
            startUI,
            lengthUI: 2, // round 在 UIMessage 层恒为 2 条 (user + assistant)
            summaryUI: buildRoundSummaryUI(compaction), // 同 helper，与 case "summary" 字节相等
            tokenReduction: originalTokens - compaction.summaryTokens,
            roundIndex: i, // 状态机 §8.4.4.3 逻辑 round 索引（0-based）
          });
        }
        break;
      }
    }
  }

  // ── tail: 未配对的尾部消息（通常是新 Un）────────────────────
  // tail 已是 ZapvolMessage（UIMessage），无需转换；sanitizeFileParts 处理大文件附件
  for (const tailMsg of tail) {
    uiMessages.push(sanitizeFileParts(tailMsg) as UIMessage);
  }

  // ── 唯一一次 ModelMessage 边界转换 ──────────────────────────
  const modelMessages = await toModelMessages(uiMessages);

  return { initialModelMessages: modelMessages, summarizedRoundCount: summaryCount, crCandidates };
}

// ============================================================================
// 跨轮次前置还原（Rn 末 index → 还原后的 UIMessage）
// ============================================================================

/**
 * 对单个 round 的 (user, assistant) UIMessage 做前置还原（tool 截断 + stage 摘要）。
 *
 * Rn 末的压缩快照由三个 index 字段描述：
 *   - compactedRounds       — round 层（prepareInitialMessages 的 resolveRoundStatus 处理）
 *   - compactedToolIds      — tool 层（本函数前置还原）
 *   - compactedStageIds     — stage 层（本函数前置还原）
 *
 * 设计要点：**以 round 为单位还原**，在 prepareInitialMessages 的 buildResult per-round
 * 累积过程中调用。round 在 UIMessage 层恒为 2 条（user + assistant），还原过程
 * 仅修改 assistant.parts 内容（tool part 替换 / stage 段插入 summary text part），
 * 不增减消息数 —— 因此 buildResult 里 startUI/lengthUI 天然正确无需后处理。
 *
 * Cache vs Index：
 *   - Cache（.compact.json / .stage.json）：潜在可压缩的内容
 *   - Index（compactedToolIds / compactedStageIds）：Rn 末实际应用的压缩决策
 *   本函数以 Index 为准，Cache 为数据源。index 未记录的条目即使有 cache 也不还原。
 *
 * Stage 还原 inline 重组（不改 message 数），与 live tryStageCompactionAt 输出
 * byte-identical（保 prompt cache）。
 *
 * **UIMessage 层操作**：与 step-compactor.replayAll 共用 applyToolRestoration /
 * applyStageRestorationSingleRound（同 helper 同输入 → 同输出，byte-identity 结构性保证）。
 */
async function restorePriorCompactionsUI(
  roundUIMessages: UIMessage[],
  priorCompactedToolIds: ReadonlySet<string> | undefined,
  priorCompactedStageIds: ReadonlySet<string> | undefined,
  deps: CompactionDeps,
): Promise<UIMessage[]> {
  const hasTools = priorCompactedToolIds && priorCompactedToolIds.size > 0;
  const hasStages = priorCompactedStageIds && priorCompactedStageIds.size > 0;
  if (!hasTools && !hasStages) return roundUIMessages;

  let uiMessages = roundUIMessages;
  if (hasTools) uiMessages = await applyToolRestoration(uiMessages, priorCompactedToolIds, deps);
  if (hasStages) uiMessages = await applyStageRestorationSingleRound(uiMessages, priorCompactedStageIds, deps);
  return uiMessages;
}

// ============================================================================
// 消息解析（拆分轮次 + 尾部）
// ============================================================================

/**
 * 将消息列表拆分为完整轮次 + 未配对的尾部消息。
 *
 * 标准场景：
 *   输入 [U1, A1, U2, A2, U3] → rounds=[{U1,A1}, {U2,A2}], tail=[U3]
 *
 * 连续 user 消息场景（连发 / HITL 追加）：
 *   输入 [U1, U2, A1, U3] → rounds=[{U1∪U2, A1}], tail=[U3]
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
 * 将 tail 中 tokens 超过 `tailCeiling` 的 text part 写入沙箱并替换为占位符。
 *
 * 场景：用户一次粘贴百万级字符（日志、代码库 dump、文档）作为 prompt。tail 不在任何
 * round 内，Tier Cr（轮次降级）无法作用；若不预处理，raw tail 直接进首次 LLM 调用必定穿顶。
 *
 * 单 part 阈值同 `tailCeiling`（tokens）。一个 part 本身不超阈值就不动 —— 避免把
 * 用户的多条小消息打碎；只有"单条巨型 text"才会被转文件。
 *
 * 写入失败保留原 part，不 break 流程 —— 让后续 tier（Ct / Cs）仍有机会。
 */
async function sanitizeOversizeTail(
  tail: ZapvolMessage[],
  deps: CompactionDeps,
  tailCeiling: number,
): Promise<ZapvolMessage[]> {
  if (tail.length === 0) return tail;
  if (countTokens(tail) <= tailCeiling) return tail;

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
        const tokens = countTokens(part.text);
        if (tokens <= tailCeiling) return part;

        const partKey = `${msg.id}-${partIdx}`;
        const filePath = await offloadUserInput(deps, partKey, part.text);
        if (!filePath) return part; // 落盘失败：保留原文，不中断

        log.info("compaction.tail_text_offloaded", {
          taskId: deps.taskId,
          partKey,
          tokens,
          tailCeiling,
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
