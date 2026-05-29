/**
 * 步骤内压缩编排。agent loop 每步 prepareStep 调用,按信息损失递增执行 graceful degradation:
 *
 *   Ct  工具压缩——体积保护最新尾段,单工具破硬顶强制压缩;主路径调 tool 自身 compact 钩子
 *       (与 onToolCallFinish 共享 toolMap —— onToolCallFinish 是 C2 背景预压,
 *        本路径是 step-time fallback,如 MCP 工具未触发预压等场景)
 *   Cr  整轮折叠——按预算压力激活 roundReplacements(precompute 已在 onFinish 完成)
 *       C3 (主释放) 只动 [0, protectedFromIndex);C4 (K_RECENT 降级) 用尽 C3 后动
 *       [protectedFromIndex, length) + 注入 task_reminder 通知 agent。
 *   D   drop 兜底——D1 替换 tool 为固定 placeholder;D2 抛 ContextLengthError 给主循环
 *
 * **跨步幂等重放**:AI SDK 6 不把 prepareStep 返回写回累加器,每步都是 raw 态重拼
 * (`dist/index.mjs:4219`/`:7109`)。所以每步 compact() 前置重放历史决策:
 * roundCompaction.appliedCount 单调递增 + tool 形态从 stepCompactor 内存 toolMap 套用。
 *
 * Phase 1 入口 `toUIMessages`,两层还原(round + tool)全程在 UIMessage 层,
 * 末端 `toModelMessages` 转回。与 prepareRoundMessages 共享 UIMessage 路径 →
 * 跨步字节相等是结构性保证。
 */

import { type ModelMessage, type UIMessage } from "ai";

import { ContextLengthError } from "../errors";
import { computeBudget } from "./budget";
import { ROUND_UI_SPAN } from "./config";
import { countCurrentStepInputTokens } from "./step-input";
import { applyToolRestoration, compactTools, dropTools } from "./tool-compact";
import type { CompactionDeps, CompactResult, RoundReplacement, StepCompactorState } from "./types";
import { estimateTokens, toModelMessages } from "./utils/messages";
import { toUIMessages } from "./utils/model-to-ui";

// ============================================================================
// 公开 API
// ============================================================================

/**
 * In-progress round 的 seed —— HITL pause/resume 跨 loop 持久化的内存状态。
 *
 * 在 round 自然完成时清空;HITL pause 时由 `finalizeRound` 序列化到 task.metadata。
 */
export interface InProgressSeed {
  toolCompactions: Record<string, unknown>;
  activatedExtraRounds: number;
}

/**
 * 创建 prepareStep 用的步骤内压缩函数。
 *
 * 封装本轮压缩状态 + roundReplacements;暴露 `apply()` + 状态读取 getter
 * (供 finalizeRound 持久化 checkpoint)。
 *
 * `inProgressSeed` 用于 HITL pause/resume 跨 loop 重建内存:Loop K 末序列化的
 * toolMap + 已激活 Cr 数,在 Loop K+1 起手 seed 进 stepCompactor 闭包。
 * Round 起手(非 HITL resume)传 undefined,从空状态开始。
 */
export function createStepCompactor(
  deps: CompactionDeps,
  summarizedRoundCount: number,
  roundReplacements: RoundReplacement[],
  /**
   * `roundReplacements[protectedFromIndex..length)` 是 K_RECENT 保护的。
   *  - C3 (Cr 主释放) 只激活 `[0, protectedFromIndex)`
   *  - C4 (K_RECENT 降级) 用尽 C3 后激活 `[protectedFromIndex, length)`,每个注入 reminder
   *
   * 不传 → 默认 `roundReplacements.length`(全无保护,所有 replacement 都属 C3)。
   * 适用于纯单测场景。
   */
  protectedFromIndex?: number,
  inProgressSeed?: InProgressSeed,
) {
  const state: StepCompactorState = {
    deps,
    summarizedRoundCount,
    // Tier Cr:precompute 池(freeze 防构造后被调用方 mutate)+ runtime counter
    roundReplacements: Object.freeze([...roundReplacements]) as readonly RoundReplacement[],
    protectedFromIndex: protectedFromIndex ?? roundReplacements.length,
    roundCompaction: { appliedCount: inProgressSeed?.activatedExtraRounds ?? 0 },
    // Tier Ct:工具压缩 —— Map 是唯一数据源(v2 设计,无沙箱 cache)
    toolCompaction: {
      compactedParts: new Map(Object.entries(inProgressSeed?.toolCompactions ?? {})),
      totalReduction: 0,
    },
  };

  const log = deps.logger.child({ module: "step-compactor" });

  // 监控埋点用 —— 跟踪 trigger 频率(buffer 大小是否合理的核心 metric)
  let stepIndex = 0;
  let lastTriggerStepIndex = -1;

  return {
    /**
     * 对 compact() 算法的薄包装:保同签名 `(messages) => CompactResult`,多一层错误兜底。
     *
     * 错误处理策略:
     *   - **`ContextLengthError`(D2)**:透传给 agent 主循环,
     *     主循环可决定终止 round / 切大窗口模型 / 提示用户。
     *   - **其他 throw**:降级到"raw messages + 保 cache 边界",不污染外层 agent run。
     *     适用于 LLM 临时故障 / sandbox I/O 错误等可恢复场景。
     */
    apply: async (messages: ModelMessage[]): Promise<CompactResult> => {
      const currentStep = stepIndex++;
      const prefixEndBefore = prefixEnd(state) - 1;
      const appliedBefore = state.roundCompaction.appliedCount;
      const toolMapBefore = state.toolCompaction.compactedParts.size;
      try {
        const result = await compact(messages, state, currentStep);
        const triggered =
          state.roundCompaction.appliedCount > appliedBefore ||
          state.toolCompaction.compactedParts.size > toolMapBefore;
        if (triggered) {
          // cache.loop_compaction_event — 主要 cache 监控数据源(operations/dashboards.md)
          // stepsSinceLastTrigger 是 buffer 大小是否合理的关键 metric(目标 >= 5)
          log.info("cache.loop_compaction_event", {
            taskId: deps.taskId,
            stepIndex: currentStep,
            stepsSinceLastTrigger: lastTriggerStepIndex >= 0 ? currentStep - lastTriggerStepIndex : null,
            cacheBreakpointShift: {
              from: prefixEndBefore,
              to: result.compactedPrefixEnd,
              moved: result.compactedPrefixEnd !== prefixEndBefore,
            },
            roundCompactionDelta: state.roundCompaction.appliedCount - appliedBefore,
            toolCompactionDelta: state.toolCompaction.compactedParts.size - toolMapBefore,
          });
          lastTriggerStepIndex = currentStep;
        }
        return result;
      } catch (error) {
        // D2:context overflow 必须透传,agent 主循环负责处理
        if (error instanceof ContextLengthError) throw error;

        log.error("compaction.step_compact_failed", {
          taskId: deps.taskId,
          appliedCrCount: state.roundCompaction.appliedCount,
          error,
        });
        return {
          messages,
          compactedPrefixEnd: state.summarizedRoundCount + state.roundCompaction.appliedCount - 1,
        };
      }
    },
    /**
     * 直接暴露 toolCompaction.compactedParts Map(onToolCallFinish 写入路径)。
     *
     * onToolCallFinish 钩子在工具完成时同步写 Map.set(toolCallId, compactedPart) ——
     * 下一个 prepareStep 的 Phase R 直接套用,无关键路径 LLM、无 race。
     */
    get toolMap(): Map<string, unknown> {
      return state.toolCompaction.compactedParts;
    },
    /** 运行时激活的 RoundReplacement 数(round 层 index)。HITL resume 时含 seed 部分。*/
    get roundCompactedCount(): number {
      return state.roundCompaction.appliedCount;
    },
    /**
     * Step 内额外激活的 Cr round 数(= appliedCount)。
     *
     * 与 `roundCompactedCount` 同语义,命名对齐 inProgressRound.activatedExtraRounds
     * (HITL pause 时序列化到 task.metadata)。
     */
    get activatedExtraRounds(): number {
      return state.roundCompaction.appliedCount;
    },
    /** 本轮压缩过的 toolCallId 列表(从 toolMap.keys() 派生) */
    get compactedToolIds(): string[] {
      return Array.from(state.toolCompaction.compactedParts.keys());
    },
    /** 运行时(步内)激活的 RoundReplacement 列表 —— finalizeRound 写压缩标记时枚举 assistantId。*/
    get activatedRoundReplacements(): readonly RoundReplacement[] {
      return state.roundReplacements.slice(0, state.roundCompaction.appliedCount);
    },
    /**
     * toolMap 序列化为 Record(写入 task.metadata.inProgressRound.toolCompactions)。
     *
     * HITL pause 时由 finalizeRound 调用;round 自然完成时不调用(清空 inProgressRound)。
     */
    get serializedToolCompactions(): Record<string, unknown> {
      return Object.fromEntries(state.toolCompaction.compactedParts);
    },
  };
}

// ============================================================================
// compact() 主循环
// ============================================================================

/**
 * 步骤内压缩入口(UIMessage 层流水线)。
 *
 *   Phase 0  早路径:无 replay state 且未超预算 → 直接透传 raw(保引用相等)
 *   Phase 1  Replay:toUIMessages → 重放历史 Cr/Ct 决策
 *   Phase 2  Budget check:current_step_input vs trigger
 *   Phase 3  Tier Ct → Phase 4 Tier Cr → Phase 5/6 Tier D (D1 drop / D2 throw)
 *
 * Cr/Ct 全程在 UIMessage 上做;唯一 toModelMessages 在 Phase 2 token 计算 + packResult 出口。
 */
export async function compact(
  allMessages: ModelMessage[],
  state: StepCompactorState,
  currentStep: number = 0,
): Promise<CompactResult> {
  const { deps, roundReplacements } = state;
  const log = deps.logger.child({ module: "step-compactor" });
  // 超 trigger 触发压缩;压到 stop 即停(hysteresis 防颠簸)
  const { trigger, stop, wEff, buffer } = computeBudget(deps);
  // Audit seq counter — each application within this step gets a unique seq
  let seqInStep = 0;

  // ── Phase 0: 早路径——空 state + 未超预算时直接透传 raw(避免 toUIMessages 恒等转换 allocation)
  const hasReplayState = state.roundCompaction.appliedCount > 0 || state.toolCompaction.compactedParts.size > 0;
  if (!hasReplayState) {
    const tokens0 = estimateCurrentStepInputTokens(allMessages, state, log);
    if (tokens0 < trigger) return packResultModel(state, allMessages);
  }

  // ── Phase 1: 重放所有历史决策 ────────────────────────────────
  let ui = await replayAllUI(allMessages, state);

  // ── Phase 2: 预算判断(replayedModel 是当前形态——精确路径扫尾部,兜底路径估全量)──
  const replayedModel = await toModelMessages(ui);
  let currentTokens = estimateCurrentStepInputTokens(replayedModel, state, log);

  if (currentTokens < trigger) return packResultModel(state, replayedModel);

  log.info("compaction.step_triggered", {
    taskId: deps.taskId,
    currentTokens,
    trigger,
    stop,
    wEff,
    buffer,
    overBudget: currentTokens - trigger,
    appliedCrCount: state.roundCompaction.appliedCount,
    totalReplacements: roundReplacements.length,
  });

  // tier 顺序(按信息损失递增):Ct → Cr → D。
  // 每 tier 内 / 跨 tier 切换 stop 用 stop(hysteresis);D-tier 用 trigger(到 trigger 即放行)。

  // ── Phase 3: Tier Ct —— 工具压缩 ──────────────────────────
  const prefixLen = prefixEnd(state);
  let uiPending = ui.slice(prefixLen);
  if (uiPending.length === 0) return packResultModel(state, replayedModel);

  const tokensBeforeTool = currentTokens;
  // trigger 用于 keep/hard ceiling 比例基准;stop 是 hysteresis 停止条件
  const toolResult = await compactTools(uiPending, deps, state.toolCompaction, currentTokens, trigger, stop);
  uiPending = toolResult.result;
  currentTokens = toolResult.tokensAfter;

  if (tokensBeforeTool !== currentTokens) {
    log.info("compaction.tools_compacted", {
      taskId: deps.taskId,
      tokensBefore: tokensBeforeTool,
      tokensAfter: currentTokens,
      reduction: tokensBeforeTool - currentTokens,
      totalCompacted: state.toolCompaction.compactedParts.size,
    });
  }

  if (currentTokens <= stop) return packResultUI(state, ui, uiPending);

  // ── Phase 4: Tier Cr (C3) —— 整轮折叠主释放 ──────────────
  // 只激活 [0, protectedFromIndex) 区间(K_RECENT 保护的 round 留给 C4 phase 处理)。
  let crApplied = false;
  if (state.roundCompaction.appliedCount < state.protectedFromIndex) {
    const tokensBeforeCr = currentTokens;
    const activated = activateMoreRoundReplacements(
      ui,
      uiPending,
      state,
      currentTokens,
      stop,
      state.protectedFromIndex, // 激活上限 = protected 边界
    );
    ui = activated.ui;
    uiPending = activated.uiPending;
    currentTokens = activated.tokensAfter;
    crApplied = activated.activatedCount > 0;
    if (crApplied) {
      log.info("compaction.round_degraded", {
        taskId: deps.taskId,
        phase: "C3",
        tokensBefore: tokensBeforeCr,
        tokensAfter: currentTokens,
        reduction: tokensBeforeCr - currentTokens,
        activatedCount: activated.activatedCount,
        appliedCrCount: state.roundCompaction.appliedCount,
      });

      // Audit: step_cr_activate application (one record per activation batch)
      const activatedRounds = roundReplacements
        .slice(state.roundCompaction.appliedCount - activated.activatedCount, state.roundCompaction.appliedCount)
        .map((r) => ({ assistantId: r.assistantId, roundIndex: r.roundIndex }));
      deps.auditService?.recordApplication({
        taskId: deps.taskId,
        applicationType: "step_cr_activate",
        triggeredBy: "stepCompactor",
        stepIndex: currentStep,
        phase: "phase_4_cr",
        seqInStep: seqInStep++,
        tokensBefore: tokensBeforeCr,
        tokensAfter: currentTokens,
        metadata: {
          activatedCount: activated.activatedCount,
          activatedRounds,
        },
      });
    }
    if (currentTokens <= stop) return packResultUI(state, ui, uiPending);
  }

  // ── Phase 4.5: Tier Cr (C4) —— K_RECENT 降级 ────────────
  // C3 用尽仍超 stop → 折叠 K_RECENT 保护 round。每激活一个注入 task_reminder 通知 agent
  // "上一轮已折叠,如需细节请 read_file({offloadPath})"。
  if (currentTokens > stop && state.roundCompaction.appliedCount < roundReplacements.length) {
    const tokensBeforeC3 = currentTokens;
    const activated = activateMoreRoundReplacements(
      ui,
      uiPending,
      state,
      currentTokens,
      stop,
      roundReplacements.length, // 激活上限 = 全部(含 K_RECENT)
    );
    if (activated.activatedCount > 0) {
      // 注入 reminder(每激活的 protected round 一条,但合并成单条 reminder 比一堆同质 reminder 干净)
      const foldedRoundIds = roundReplacements
        .slice(state.roundCompaction.appliedCount - activated.activatedCount, state.roundCompaction.appliedCount)
        .map((r) => `R_${r.roundIndex + 1}`)
        .join(", ");
      const reminder =
        `[Context degraded] Recent round(s) ${foldedRoundIds} were folded into summary(s) ` +
        `due to context budget pressure. The summary is in your recent message history; ` +
        `if you need specific tool details, the summary references a read_file path for full recovery.`;
      try {
        deps.addReminder?.(reminder);
      } catch (err) {
        log.warn("compaction.c3_reminder_inject_failed", { taskId: deps.taskId, err });
      }
      ui = activated.ui;
      uiPending = activated.uiPending;
      currentTokens = activated.tokensAfter;
      log.info("compaction.round_degraded", {
        taskId: deps.taskId,
        phase: "C4",
        tokensBefore: tokensBeforeC3,
        tokensAfter: currentTokens,
        reduction: tokensBeforeC3 - currentTokens,
        activatedCount: activated.activatedCount,
        appliedCrCount: state.roundCompaction.appliedCount,
        reminderSent: !!deps.addReminder,
      });

      // Audit: step_cr_activate (C4 K_RECENT degrade variant — kRecentDegrade flag in metadata)
      const activatedRounds = roundReplacements
        .slice(state.roundCompaction.appliedCount - activated.activatedCount, state.roundCompaction.appliedCount)
        .map((r) => ({ assistantId: r.assistantId, roundIndex: r.roundIndex }));
      deps.auditService?.recordApplication({
        taskId: deps.taskId,
        applicationType: "step_cr_activate",
        triggeredBy: "stepCompactor",
        stepIndex: currentStep,
        phase: "phase_4_5_k_recent",
        seqInStep: seqInStep++,
        tokensBefore: tokensBeforeC3,
        tokensAfter: currentTokens,
        metadata: {
          activatedCount: activated.activatedCount,
          activatedRounds,
          kRecentDegrade: true,
          reminderSent: !!deps.addReminder,
        },
      });
      crApplied = true;
      if (currentTokens <= stop) return packResultUI(state, ui, uiPending);
    }
  }

  // ── Phase 5: Tier D D1 —— 工具部件批量 drop ────────────────
  // 把所有未压 tool part 替换为固定 placeholder(节省比 > 90%);piggyback 在 Ct 缓存机制上
  // (加入 state.applied + 写 .compact.json,下次 replayAllUI byte-identical)。stop 用 trigger。
  if (currentTokens > trigger) {
    const tokensBeforeDrop = currentTokens;
    const dropResult = await dropTools(uiPending, deps, state.toolCompaction, currentTokens, trigger);

    if (dropResult.droppedCount > 0) {
      uiPending = dropResult.result;
      currentTokens = dropResult.tokensAfter;
      log.info("compaction.d_tier_drop_applied", {
        taskId: deps.taskId,
        droppedCount: dropResult.droppedCount,
        tokensBefore: tokensBeforeDrop,
        tokensAfter: currentTokens,
      });

      // Audit: step_d1_apply application (batch, lists toolCallIds in metadata)
      deps.auditService?.recordApplication({
        taskId: deps.taskId,
        applicationType: "step_d1_apply",
        triggeredBy: "stepCompactor",
        stepIndex: currentStep,
        phase: "phase_5_d1",
        seqInStep: seqInStep++,
        tokensBefore: tokensBeforeDrop,
        tokensAfter: currentTokens,
        metadata: {
          droppedCount: dropResult.droppedCount,
          droppedToolCallIds: dropResult.droppedToolCallIds,
        },
      });
    }
  }

  // ── Phase 6: Tier D D2 —— 硬失败(D1 后仍 > trigger,理论不可能)──
  // 抛给 agent 主循环(task-orchestrator / chat-execution / agent-handler 用 isContextLengthError 识别)。
  if (currentTokens > trigger) {
    log.warn("compaction.d_tier_unrecovered", {
      taskId: deps.taskId,
      currentTokens,
      trigger,
      stop,
      overBudget: currentTokens - trigger,
      crApplied,
      appliedCrCount: state.roundCompaction.appliedCount,
      totalReplacements: roundReplacements.length,
    });
    throw new ContextLengthError(currentTokens, trigger, stop);
  }

  return packResultUI(state, ui, uiPending);
}

// ============================================================================
// 共享 helpers(envelope + tokens 估算)
// ============================================================================

/** 压缩前缀的 UIMessage 数(ROUND_UI_SPAN 不变量见 config.ts)。*/
function prefixEnd(state: StepCompactorState): number {
  return (state.summarizedRoundCount + state.roundCompaction.appliedCount) * ROUND_UI_SPAN;
}

/** 直传路径(Phase 0/2 早返回)。compactedPrefixEnd=-1 sentinel 表示首轮无压缩前缀。*/
function packResultModel(state: StepCompactorState, messages: ModelMessage[]): CompactResult {
  return { messages, compactedPrefixEnd: prefixEnd(state) - 1 };
}

/** UIMessage 出口路径:拼 ui 前缀 + uiPending → 唯一一次 toModelMessages。*/
async function packResultUI(
  state: StepCompactorState,
  ui: UIMessage[],
  uiPending: UIMessage[],
): Promise<CompactResult> {
  const end = prefixEnd(state);
  const finalUI = [...ui.slice(0, end), ...uiPending];
  const messages = await toModelMessages(finalUI);
  return { messages, compactedPrefixEnd: end - 1 };
}

/**
 * 当前 step 的 LLM input tokens —— best-effort 估算。
 *
 *   current_step_input ≈ lastStepTotalTokens + tokens(pending tail)
 *
 * 走得通走精确:从 closure state 读 `getLastStepTotalTokens()`,命中则调 leaf
 * `countCurrentStepInputTokens` 做精确加法。走不通走粗估:未注入 / throw 时兜底
 * `estimateTokens(messages)`。
 */
function estimateCurrentStepInputTokens(
  messages: ModelMessage[],
  state: StepCompactorState,
  log: { warn: (msg: string, meta?: Record<string, unknown>) => void },
): number {
  let lastStepTotalTokens: number | null = null;
  try {
    lastStepTotalTokens = state.deps.getLastStepTotalTokens?.() ?? null;
  } catch (err) {
    log.warn("compaction.get_context_tokens_failed", { taskId: state.deps.taskId, err });
  }
  return lastStepTotalTokens !== null
    ? countCurrentStepInputTokens(messages, lastStepTotalTokens)
    : estimateTokens(messages);
}

// ============================================================================
// Phase 1: 重放(fallback + tool)
// ============================================================================

/**
 * 幂等重放历史压缩决策。同一 raw + 同一 state → 输出字节一致。
 *
 * 顺序必须与原压缩一致:Round 替换 → tool(pending 内截断)。
 * **v2**:stage 还原已删除(Cs 整层移除);tool 还原数据源是内存 toolMap 而非沙箱 cache。
 */
async function replayAllUI(allMessages: ModelMessage[], state: StepCompactorState): Promise<UIMessage[]> {
  let ui = toUIMessages(allMessages);

  // (a) Round 层:按 count 从 ORIGINAL 位置重放
  ui = applyRoundReplacements(ui, state.roundReplacements, state.roundCompaction.appliedCount);

  const prefixUiCount = prefixEnd(state);
  if (ui.length <= prefixUiCount) return ui;

  // (b) Tool:仅在 pending 区域重放(前缀是摘要消息,与 tool 无关)
  const hasTools = state.toolCompaction.compactedParts.size > 0;
  if (!hasTools) return ui;

  let uiPending = ui.slice(prefixUiCount);
  uiPending = applyToolRestoration(uiPending, state.toolCompaction.compactedParts);

  return [...ui.slice(0, prefixUiCount), ...uiPending];
}

// ============================================================================
// Phase 4: Tier Cr —— 增量激活 replacement(precompute 反应式激活)
// ============================================================================

/**
 * 从当前 roundCompaction.appliedCount 起逐个激活更多 replacement,直到达 stop 或上限。
 *
 * `maxIndex` 限制激活上限,实现 C3 / C4 phase 区分:
 *  - C3 (phase 4) 传 `protectedFromIndex` → 不动 K_RECENT 保护 round
 *  - C4 (phase 4.5) 传 `roundReplacements.length` → 允许激活到末尾
 *
 * 不重跑 `replayAllUI`(避免重转 toUIMessages + 重读 tool 缓存 I/O)。基于 Phase 1 ui
 * 的 prefix + 当前 uiPending 拼出完整视图,applyRoundReplacements idempotent 重写。
 *
 * 每激活一个 replacement 仅推 `appliedCount`(自包含持久化通过
 * setupCompactedRounds.summarized + appliedCount 写 TaskMetadata.compactedRounds)。
 */
function activateMoreRoundReplacements(
  ui: UIMessage[],
  uiPending: UIMessage[],
  state: StepCompactorState,
  currentTokens: number,
  stop: number,
  maxIndex: number,
): { ui: UIMessage[]; uiPending: UIMessage[]; tokensAfter: number; activatedCount: number } {
  const { roundReplacements, roundCompaction } = state;
  let tokens = currentTokens;
  let activatedCount = 0;

  // 记录激活前的 prefix 边界(用于拼回当前完整视图)
  const oldPrefixUiCount = prefixEnd(state);

  // 从旧到新线性激活,直到达 stop(hysteresis 停止)、达 maxIndex(phase 边界)或用尽。
  while (roundCompaction.appliedCount < maxIndex && tokens > stop) {
    const replacement = roundReplacements[roundCompaction.appliedCount];
    tokens -= replacement.tokenReduction;
    roundCompaction.appliedCount += 1;
    activatedCount += 1;
  }

  if (activatedCount === 0) {
    return { ui, uiPending, tokensAfter: tokens, activatedCount };
  }

  // 拼回当前完整视图:旧 prefix(已有 Cr)+ 当前 uiPending(含 Ct 决策),
  // 然后用新 count 重新应用 Cr 替换(旧位 idempotent,新位首次 set)。
  const fullUi = [...ui.slice(0, oldPrefixUiCount), ...uiPending];
  const newUi = applyRoundReplacements(fullUi, state.roundReplacements, roundCompaction.appliedCount);
  const newUiPending = newUi.slice(prefixEnd(state));

  return { ui: newUi, uiPending: newUiPending, tokensAfter: tokens, activatedCount };
}

// ============================================================================
// 轮次降级:幂等 applyRoundReplacements(保留 U_raw,仅替换 A)
// ============================================================================

/**
 * 对 raw UIMessage[] 依次应用前 `count` 个 Round 替换。
 *
 * 保留 `roundStart` 位的 raw user,仅把 `roundStart + 1` 位的 raw assistant 替换为
 * `replacement.assistantSummary`。数组长度不变,索引稳定。
 *
 * 幂等:同一 (messages, count) 多次调用返回相等结构。不 mutate 入参。
 */
export function applyRoundReplacements(
  messages: UIMessage[],
  replacements: readonly RoundReplacement[],
  count: number,
): UIMessage[] {
  if (count <= 0 || replacements.length === 0) return messages;
  const effectiveCount = Math.min(count, replacements.length);

  // 长度不变 → 一次复制 + per-replacement in-place 写。优于 N 次 spread 重建。
  const result = messages.slice();
  for (let i = 0; i < effectiveCount; i++) {
    const replacement = replacements[i];
    result[replacement.roundStart + 1] = replacement.assistantSummary;
  }
  return result;
}

// ============================================================================
// 仅为内部测试暴露 —— 不属于公开 API
// ============================================================================

export type { UIMessage };
