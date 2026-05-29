/**
 * Compaction 编排层 —— round 起手一次性 prep
 *
 * - prepareRoundMessages:每个 round 起手调用一次,决定 prefix 形态 + 构建 Cr precompute 池
 * - createStepCompactor:per-step 运行时动态压缩(在 step-compactor.ts)
 *
 * **UIMessage 是回放正典形态**:DB 读出来即 UIMessage(ZapvolMessage),buildResult
 * 内部全程在 UIMessage 上做 round-status 分流 + Round 替换池构建,
 * 最末端一次 toModelMessages 转成 AI SDK 入口形态。
 *
 * **v2 设计**:跨轮 tool/stage 还原已删 —— R_{n-1} 在新轮 prefix 以 raw 形态出现,
 * 超 trigger 由 stepCompactor 的 C3/C4 折叠救场。详见 redesign-v2.md §5。
 */

import { generateId, type ModelMessage, type UIMessage } from "ai";

import { isCompactBoundaryMessage, type CompactBoundaryMetadata, type ZapvolMessage } from "@zapvol/common";

import type { CompactionCheckpoint } from "../types";
import { computeBudget } from "./budget";
import { K_RECENT_ROUNDS_RAW, TAIL_CEILING_RATIO } from "./config";
import { offloadUserInput } from "./offload";
import { formatRoundSummary } from "./round-precompact";
import { applyToolRestoration } from "./tool-compact";
import type { CompactionDeps, IndexedRound, MessageCompaction, Round, RoundReplacement } from "./types";
import { frameworkSummaryPreamble, wrapTaskReminder } from "./utils/format";
import { estimateTokens, sanitizeFileParts, toModelMessages } from "./utils/messages";

/** Zero-value checkpoint — used when no previous checkpoint is provided. */
const EMPTY_CHECKPOINT: CompactionCheckpoint = {};

/**
 * 倒序找最近一条压缩标记(compact_boundary message)。无则返回 null。
 *
 * 压缩标记是 compaction 状态的唯一权威 —— 多条历史保留作为审计,LLM 入参时
 * 仅最近一条参与派生(它是累积写,自带全量分区)。
 */
export function findLastCompactBoundary(messages: ZapvolMessage[]): CompactBoundaryMetadata | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    const msg = messages[i];
    if (isCompactBoundaryMessage(msg) && msg.metadata) return msg.metadata;
  }
  return null;
}

// ============================================================================
// 类型
// ============================================================================

export interface PrepareRoundMessagesResult {
  modelMessages: ModelMessage[];
  /** 前缀中已 summary 的 round 数（round 计数；UIMessage 数 = `× ROUND_UI_SPAN`）。*/
  summarizedRoundCount: number;
  /**
   * raw round 的 Cr precompute 池（从旧到新），step compactor 按预算压力按序激活。
   *
   * **v2 设计**：包含所有 raw round 的 RoundReplacement（含 K_RECENT 保护的），让
   * stepCompactor 的 C4 phase 在 C3 用尽仍超 budget 时降级激活。setup phase 仍按
   * K_RECENT hard 保护（不在 setup 把保护轮转 summary）。
   */
  roundReplacements: RoundReplacement[];
  /**
   * `roundReplacements[protectedFromIndex..length)` 是 K_RECENT 保护的（C4 phase 才能激活）。
   *
   * stepCompactor:
   * - C3 (Cr 主释放) 只激活 [0, protectedFromIndex)
   * - C4 (K_RECENT 降级) 激活 [protectedFromIndex, length)，每激活一个注入 task_reminder
   */
  protectedFromIndex: number;
  /**
   * Setup phase 决策的 round 压缩分区(从最旧起连续记录的 assistantId 列表)。
   *
   * finalizeRound 据此 + `stepCompactor.activatedExtraRounds` 列出"本轮新增压缩"的
   * assistantId,写入新压缩标记。运行时不可变,与 `modelMessages` 同寿命。
   *
   * 累计语义 = 自 round 起始到本轮 setup 结束,所有处于 summary / dropped 状态的 assistantId。
   */
  setupCompactedRounds: { summarized: string[]; dropped: string[] };
}

/**
 * 每轮状态:
 *   raw     — 原始消息,完整保留(Un + An 所有 steps)
 *   summary — 保留 raw Un,An 替换为 assistant-role summary(占 2 UIMessage,U/A 交替)
 *   dropped — 直接丢弃(最旧的摘要轮次,tokens 仍不够时移除整 round)
 */
type RoundStatus = "raw" | "summary" | "dropped";

/**
 * 判定某 round 是否受 K_RECENT_ROUNDS_RAW 保护(setup phase 不进 Cr 候选,
 * step-time C4 phase 可降级激活 + 注入 reminder)。
 *
 * `computeRoundStatuses` 与 `buildResult` 双方共享此判定,抽 helper 防漂移。
 *
 * 导出仅供单测;生产代码无跨文件 caller。
 */
export function isRoundProtected(roundIndex: number, totalRounds: number): boolean {
  return roundIndex >= totalRounds - K_RECENT_ROUNDS_RAW;
}

// ============================================================================
// 公开 API
// ============================================================================

/**
 * 准备 agent round 起手消息(round 入口一次性产出 modelMessages + Cr precompute 池)。
 *
 * 输出结构:[RoundSummary 前缀] + [raw rounds] + [Un]。全程在 UIMessage 层累积,
 * 末端唯一一次 toModelMessages。
 * * 派生压缩态的权威源是 messages 流中最近一条压缩标记(role="meta",subtype="compact_boundary")——
 * 其 metadata 携带累积分区(assistantId → status)。本函数倒序找一次,直接据此 derive
 * initial status,无需从 checkpoint 还原。
 *
 * @param messages       完整消息流(含历史压缩标记,本函数会跳过它们做 round 配对)
 * @param compactionMap  assistantId → MessageCompaction(summary 内容仓库)
 * @param deps           注入依赖
 * @param checkpoint     上一步 totalTokens 缓存 + HITL in-progress 状态。省略 = 首轮。
 */
export async function prepareRoundMessages(
  messages: ZapvolMessage[],
  compactionMap: Map<string, MessageCompaction>,
  deps: CompactionDeps,
  checkpoint?: CompactionCheckpoint,
): Promise<PrepareRoundMessagesResult> {
  const { lastStepTotalTokens, lastRoundToolMap } = checkpoint ?? EMPTY_CHECKPOINT;
  const log = deps.logger.child({ module: "compaction-orchestrator" });

  /** 预算上下文:超过 trigger 触发压缩;内部循环压到 stop(hysteresis) */
  const { wEff, trigger, stop } = computeBudget(deps);
  /** 所有完整轮次 [R1, R2, ..., Rn-1] + 未配对尾部(通常是新 Un)。splitRoundsAndTail 已过滤压缩标记。 */
  const { rounds, tail } = splitRoundsAndTail(messages);

  // ── Step 0: 尾部超大用户输入转文件 ───────────────────────────
  // round 降级只能作用于已配对的 round;新 Un 在 tailMsg 里无保护。若用户一次粘贴巨量文本
  // 直接让 tailMsg 穿顶。把超过 `trigger × TAIL_CEILING_RATIO` 的 text part 写入沙箱文件、
  // 用占位符替换 —— 模型按需 read_file 取回,与工具输出 offload 的语义一致。
  const tailBudget = Math.floor(trigger * TAIL_CEILING_RATIO);
  const tailMsg = await sanitizeOversizeTail(tail, deps, tailBudget);

  // ── Step 1: 推算 lastRoundToolMap 是否还需要套用 ──────────────
  // Path A: 跨轮 Ct 继承。若上一轮的 RoundSummary 已 ready,Cr 在 applyCompressionPolicy
  // 阶段会接管该 round 的 prefix(整 A 替换为 summary,toolMap entry 的 toolCallId 在新
  // prefix 内不存在,自动失效)。仅 Cr 未 ready 时 toolMap 才有用,套用到 raw round
  // 的 assistant.parts 让 prefix 反映压缩态。
  const lastBoundary = findLastCompactBoundary(messages);
  const lastRoundCrReady =
    lastRoundToolMap != null && compactionMap.get(lastRoundToolMap.assistantId)?.summaryTokens != null;
  const effectiveLastRoundToolMap = lastRoundCrReady ? undefined : lastRoundToolMap;

  // ── Step 2: 第一次 buildResult — 基于初始 status(仅 boundary 还原)+ 套用 toolMap ──
  const initialStatus = deriveFromBoundary(rounds, lastBoundary);
  let built = await buildResult(rounds, initialStatus, compactionMap, tailMsg, effectiveLastRoundToolMap);

  // ── Step 3: token 估算 — max(messages 估算, 上一步实测 + tail) ──
  // 双轨保安全:
  //   (a) estimateTokens(modelMessages) — 反映"将要发给 LLM 的 prefix 形态"(已套 toolMap)。
  //       Path A 修复了跨轮场景下 messages = raw 但 lastStepTotalTokens = 压缩态的不一致。
  //       但 modelMessages 不含 system prompt + tools schema —— 这部分开销 (~5-20K) 漏算。
  //   (b) lastStepTotalTokens + estimateTokens(tail) — 上一步 LLM 实测(含 system + tools),
  //       加新 tail 的估算。跨轮场景下 lastStepTotalTokens 反映 R_n 压缩态(不是当前 prefix
  //       形态),所以单用此值在 race B/C 会**低估**(prefix 是 raw,但数字是压缩态)。
  // 取 max 是安全偏保守:Path A 修好后 (a) 接近真实,(b) 兜底 system 开销。
  const messagesEstimate = estimateTokens(built.modelMessages);
  const stepBasedEstimate = lastStepTotalTokens != null ? lastStepTotalTokens + estimateTokens(tailMsg) : 0;
  let inputTokens = Math.max(messagesEstimate, stepBasedEstimate);

  // ── Step 4: 超 trigger 触发压缩 — applyCompressionPolicy + 重新 build ──
  let finalStatus = initialStatus;
  if (inputTokens > trigger) {
    finalStatus = applyCompressionPolicy(initialStatus, rounds, compactionMap, inputTokens, trigger, stop);
    built = await buildResult(rounds, finalStatus, compactionMap, tailMsg, effectiveLastRoundToolMap);
    inputTokens = Math.max(estimateTokens(built.modelMessages), stepBasedEstimate);
  }
  const setupCompactedRounds = tallyStatus(rounds, finalStatus);

  const needsCompaction = finalStatus !== initialStatus;
  log.info("compaction.initial_decision", {
    taskId: deps.taskId,
    rounds: rounds.length,
    tailMessages: tailMsg.length,
    inputTokens,
    messagesEstimate,
    stepBasedEstimate,
    trigger,
    stop,
    wEff,
    contextWindow: deps.contextWindow,
    needsCompaction,
    crossRoundToolMapApplied:
      effectiveLastRoundToolMap != null && Object.keys(effectiveLastRoundToolMap.toolCompactions).length > 0,
    lastRoundCrReady,
    boundarySummarized: lastBoundary?.rounds.filter((r) => r.status === "summary").length ?? 0,
    boundaryDropped: lastBoundary?.rounds.filter((r) => r.status === "dropped").length ?? 0,
    setupSummarized: setupCompactedRounds.summarized.length,
    setupDropped: setupCompactedRounds.dropped.length,
    rawCount: rounds.length - setupCompactedRounds.summarized.length - setupCompactedRounds.dropped.length,
  });

  // ── Step 5: Audit — record setup-phase application events ─────────
  // Each setup decision generates one application record. productionId is null
  // (setup_cr/dropped reference compactionMap entries that are produced elsewhere by
  // generateRoundSummary background job; relation can be reconstructed via assistantId).
  // setup_path_a_ct is unique to Path A — records when the cross-round toolMap was applied.
  if (effectiveLastRoundToolMap != null && Object.keys(effectiveLastRoundToolMap.toolCompactions).length > 0) {
    deps.auditService?.recordApplication({
      taskId: deps.taskId,
      assistantId: effectiveLastRoundToolMap.assistantId,
      applicationType: "setup_path_a_ct",
      triggeredBy: "prepareRoundMessages",
      stepIndex: null,
      phase: "setup",
      seqInStep: null,
      tokensBefore: null,
      tokensAfter: null,
      metadata: {
        toolMapEntryCount: Object.keys(effectiveLastRoundToolMap.toolCompactions).length,
        sourceAssistantId: effectiveLastRoundToolMap.assistantId,
      },
    });
  }
  for (const assistantId of setupCompactedRounds.summarized) {
    deps.auditService?.recordApplication({
      taskId: deps.taskId,
      assistantId,
      applicationType: "setup_cr",
      triggeredBy: "prepareRoundMessages",
      stepIndex: null,
      phase: "setup",
      seqInStep: null,
      tokensBefore: null,
      tokensAfter: null,
      metadata: null,
    });
  }
  for (const assistantId of setupCompactedRounds.dropped) {
    deps.auditService?.recordApplication({
      taskId: deps.taskId,
      assistantId,
      applicationType: "setup_dropped",
      triggeredBy: "prepareRoundMessages",
      stepIndex: null,
      phase: "setup",
      seqInStep: null,
      tokensBefore: null,
      tokensAfter: null,
      metadata: null,
    });
  }

  return {
    modelMessages: built.modelMessages,
    summarizedRoundCount: setupCompactedRounds.summarized.length,
    roundReplacements: built.roundReplacements,
    protectedFromIndex: built.protectedFromIndex,
    setupCompactedRounds,
  };
}

// ============================================================================
// 压缩决策
// ============================================================================

/**
 * 阶段 A —— 按最近压缩标记的 rounds[] 派生初始 status。
 *
 * rounds[] 是累积分区(assistantId → status),直接 lookup。未在压缩标记中的
 * assistant 默认 raw —— 含本轮新增的 round + 那些标记之后未参与压缩的 round。
 */
function deriveFromBoundary(rounds: IndexedRound[], lastBoundary: CompactBoundaryMetadata | null): RoundStatus[] {
  if (!lastBoundary) return rounds.map(() => "raw");
  const lookup = new Map(lastBoundary.rounds.map((r) => [r.assistantId, r.status]));
  return rounds.map((r) => lookup.get(r.assistant.id) ?? "raw");
}

/**
 * 阶段 B —— 超阈值时的递进压缩。返回新数组,不修改入参。
 *
 *   Phase 1: raw → summary 从旧到新替换(hysteresis 压到 stop)
 *   Phase 2: 仍超 → summary → dropped 从旧到新(兜底到 trigger;drop 不强求 stop)
 *
 * 候选保护:最新 K_RECENT_ROUNDS_RAW 个已结束 round 不进 Cr(agent 推理依赖近期上下文)。
 * 两个 phase 均跳过保护轮次;共享 `isRoundProtected` helper 防与 buildResult 漂移。
 */
function applyCompressionPolicy(
  initialStatus: RoundStatus[],
  rounds: IndexedRound[],
  compactionMap: Map<string, MessageCompaction>,
  inputTokens: number,
  trigger: number,
  stop: number,
): RoundStatus[] {
  const status = [...initialStatus];

  /** 获取某轮的原始 token 数(优先用 compaction 精确值,fallback 为估算) */
  const getOriginalTokens = (i: number) => {
    const c = compactionMap.get(rounds[i].assistant.id);
    return c?.originalTokens ?? estimateTokens([rounds[i].user, rounds[i].assistant]);
  };
  const isProtected = (i: number) => isRoundProtected(i, rounds.length);

  // ── Phase 1: raw → summary(hysteresis 到 stop)────────
  let remaining = inputTokens - stop;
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

  // ── Phase 2: summary → dropped(兜底到 trigger;drop 是底线,到 trigger 即放行)────
  // 换算:currentSize = stop + remaining;remainingToTrigger = currentSize - trigger
  let remainingToTrigger = remaining - (trigger - stop);
  for (let i = 0; i < rounds.length; i++) {
    if (remainingToTrigger <= 0) break;
    if (status[i] !== "summary") continue;
    if (isProtected(i)) continue;
    const c = compactionMap.get(rounds[i].assistant.id);
    if (!c?.summaryTokens) continue;
    status[i] = "dropped";
    remainingToTrigger -= c.summaryTokens;
  }

  return status;
}

/** 单次遍历汇总 status 数组的 summary/dropped 分区 —— 列出对应的 assistantId */
function tallyStatus(rounds: IndexedRound[], status: RoundStatus[]): { summarized: string[]; dropped: string[] } {
  const summarized: string[] = [];
  const dropped: string[] = [];
  for (let i = 0; i < status.length; i++) {
    if (status[i] === "summary") summarized.push(rounds[i].assistant.id);
    else if (status[i] === "dropped") dropped.push(rounds[i].assistant.id);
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
 * 内容（results / fileChanges / facts / keyDecisions）本就是 assistant 视角的产出。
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
 * `buildResult` 的返回值 —— `PrepareRoundMessagesResult` 减去 `setupCompactedRounds`
 * 和 `summarizedRoundCount`(由 caller 据 finalStatus 的 tally 派生)。
 */
interface BuildResultOutput {
  modelMessages: ModelMessage[];
  roundReplacements: RoundReplacement[];
  protectedFromIndex: number;
}

/**
 * 按 roundStatus 在 UIMessage 层遍历构建消息 + roundReplacements 池，末端 toModelMessages。
 *
 * 关键不变量：被处理的 round 恒占 ROUND_UI_SPAN 条（dropped 除外）→ roundStart 跨 round 语义一致。
 *
 * **Path A 跨轮 Ct 套用**: 若 `lastRoundToolMap` 在(说明上一轮 Cr 未 ready),且某 raw round
 * 的 assistant.id 匹配 `lastRoundToolMap.assistantId`,套用 toolMap 到该 round.assistant.parts
 * → A 进 prefix 时是压缩态(每 tool output 被压缩 placeholder 替换),信息**质量降级**而非**丢失**。
 * Cr 接管的 round(status="summary")不需要套用 —— A.parts 整个被 summary 替换,
 * toolMap entry 的 toolCallId 在新 prefix 内不存在,自动失效。
 */
async function buildResult(
  rounds: IndexedRound[],
  roundStatus: RoundStatus[],
  compactionMap: Map<string, MessageCompaction>,
  tail: ZapvolMessage[],
  lastRoundToolMap: CompactionCheckpoint["lastRoundToolMap"],
): Promise<BuildResultOutput> {
  /** UIMessage 累加器（最末端转 ModelMessage[]）*/
  const uiMessages: UIMessage[] = [];
  /** raw round 的 Cr 候选池（从旧到新），含 K_RECENT 保护的（C4 phase 用） */
  const roundReplacements: RoundReplacement[] = [];
  /** [protectedFromIndex, length) 是 K_RECENT 保护的 RoundReplacement(仅 C4 可激活) */
  let protectedFromIndex = -1;

  // Cross-round Ct 套用准备:把 toolMap 包成 Map 给 applyToolRestoration 复用,key 是 toolCallId
  const toolMap: ReadonlyMap<string, unknown> | undefined = lastRoundToolMap
    ? new Map(Object.entries(lastRoundToolMap.toolCompactions))
    : undefined;

  // ── 遍历每轮，按状态生成对应的 UIMessage ─────────────────────
  for (let i = 0; i < rounds.length; i++) {
    const round = rounds[i];
    const compaction = compactionMap.get(round.assistant.id);

    switch (roundStatus[i]) {
      // dropped: 直接丢弃，不输出任何消息（U 和 A 都不进 prefix）
      case "dropped":
        break;

      // summary: 保留 raw U_n + A summary（占 ROUND_UI_SPAN 条；与 raw case 等长，roundStart 跨 round 一致）。
      // applyCompressionPolicy 仅在 compaction 非空时才设 status="summary"，此处 throw 兜住该 invariant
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

      // raw: 完整保留 user+assistant；为可压缩 round 准备 RoundReplacement(含 K_RECENT 保护的)。
      // v2: K_RECENT 是 soft 优先级 —— protectedFromIndex 标记保护边界,C4 phase 可降级激活。
      //
      // Path A 跨轮 Ct 继承:若该 round 是 lastRoundToolMap.assistantId 对应的轮(上一轮),
      // 通过 applyToolRestoration 套用 toolMap 到 assistant.parts —— prefix 内该 round 的
      // tool output 是压缩 placeholder,而非 raw。这是 race B/C 时 K_RECENT 保护被击穿场景下
      // 保留信息的唯一兜底(详见 walkthrough §6 决定理由 1)。
      case "raw": {
        // 记录该 round 在 UIMessage[] 中的起始位置（user UIMessage 的索引）
        const roundStart = uiMessages.length;

        uiMessages.push(round.user as UIMessage);

        // Path A: 仅当 toolMap 在且匹配该 round 时套用。匹配判断用 assistantId(单一上轮);
        // applyToolRestoration 是幂等的,toolCallId 不在 round.assistant.parts 内直接 no-op。
        let assistantToEmit: UIMessage = round.assistant as UIMessage;
        if (toolMap && lastRoundToolMap && round.assistant.id === lastRoundToolMap.assistantId) {
          const restored = applyToolRestoration([assistantToEmit], toolMap);
          assistantToEmit = restored[0];
        }
        uiMessages.push(assistantToEmit); // 恒推入 2 条 UIMessage

        // 有 RoundSummary 可用 → push RoundReplacement(K_RECENT 保护 round 也 push,
        // 标记 protectedFromIndex 给 stepCompactor 区分 C3/C4 阶段)。
        // tokenReduction = (assistant tokens) - summaryTokens —— 应用替换时 raw user 保留,
        // 仅 raw assistant 被 summary 取代。从 originalTokens(含 U+A)中减去 user 的份额,
        // 避免高估节省导致 Cr 提前停(fall-through 到 D-tier)。
        if (compaction?.summaryTokens) {
          const originalTokens = compaction.originalTokens ?? estimateTokens([round.user, round.assistant]);
          const userTokens = estimateTokens(round.user);
          const tokenReduction = Math.max(0, originalTokens - userTokens - compaction.summaryTokens);
          // K_RECENT 保护开始的位置:第一个被保护的 raw round 在 roundReplacements 里的 index
          if (isRoundProtected(i, rounds.length) && protectedFromIndex < 0) {
            protectedFromIndex = roundReplacements.length;
          }
          roundReplacements.push({
            roundIndex: i,
            assistantId: round.assistant.id,
            roundStart,
            assistantSummary: buildRoundSummary(compaction),
            tokenReduction,
            originalTokens,
            summaryTokens: compaction.summaryTokens,
          });
        }
        break;
      }
    }
  }

  // 没有任何 K_RECENT 保护 round 入池 → protectedFromIndex = roundReplacements.length(空区段)
  if (protectedFromIndex < 0) protectedFromIndex = roundReplacements.length;

  // tail：未配对尾部（通常是新 Un）；sanitizeFileParts 处理大文件附件
  for (const tailMsg of tail) {
    uiMessages.push(sanitizeFileParts(tailMsg) as UIMessage);
  }

  const modelMessages = await toModelMessages(uiMessages);

  return {
    modelMessages,
    roundReplacements,
    protectedFromIndex,
  };
}

// ============================================================================
// 消息解析（拆分轮次 + 尾部）
// ============================================================================

/**
 * 拆分为完整轮次 + 未配对尾部。
 *
 * 标准:[U1, A1, U2, A2, U3] → rounds=[{U1,A1}, {U2,A2}], tail=[U3]
 * 连发 user(HITL 追加):[U1, U2, A1, U3] → rounds=[{U1∪U2, A1}], tail=[U3]
 *   连续 user 的 parts 合并为一条,保留第一条的 id/索引。
 *
 * meta role 的压缩标记(compact_boundary)**不参与配对**(它是 zapvol 内部记账,
 * 不属于对话流);本函数遍历时直接跳过,但不影响 round 配对的索引计数。
 */
function splitRoundsAndTail(messages: ZapvolMessage[]): { rounds: IndexedRound[]; tail: Round["user"][] } {
  const rounds: IndexedRound[] = [];
  let roundUser: { msg: Round["user"]; idx: number } | null = null;

  for (let i = 0; i < messages.length; i++) {
    const msg = messages[i];
    // meta role 是 zapvol 内部记账(目前只有 compact_boundary),不进 round 配对
    if (msg.role === "meta") continue;
    if (msg.role === "user") {
      if (roundUser) {
        // 连续 user 消息:合并 parts 到一条,避免前一条丢失。
        // 本地局部变量解决 TS spread 对 Extract<union> 的限制。
        const prev = roundUser.msg;
        const merged: Round["user"] = { ...prev, parts: [...prev.parts, ...msg.parts] };
        roundUser = { msg: merged, idx: roundUser.idx };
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
  const tail: Round["user"][] = roundUser ? [roundUser.msg] : [];
  return { rounds, tail };
}

// ============================================================================
// 超大尾部 user 输入转文件（prepareRoundMessages 预检）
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
