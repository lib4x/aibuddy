/**
 * 步骤内压缩编排。agent loop 每步 prepareStep 调用，按信息损失递增执行 4 tier：
 *
 *   Ct  工具压缩——体积保护最新尾段，单工具破硬顶强制压缩；主路径调 tool 自身 compact 钩子
 *   Cs  段级 LLM 摘要——stage-aware（write_todos 分组）+ linear cutoff 回退
 *   Cr  整轮折叠——按预算压力激活 roundReplacements（precompute 已在 onFinish 完成）
 *   D   drop 兜底——D1 替换 tool 为固定 placeholder；D2 抛 ContextLengthError 给主循环
 *
 * **跨步幂等重放**：AI SDK 6 不把 prepareStep 返回写回累加器，每步都是 raw 态重拼
 * （`dist/index.mjs:4219`/`:7109`）。所以每步 compact() 前置重放历史决策：
 * roundCompaction.appliedCount 单调递增 + tool/stage applied 从 .compact.json / .stage.json
 * 缓存按 id 重放。
 *
 * Phase 1 入口 `toUIMessages`，三层还原全程在 UIMessage 层，末端 `toModelMessages` 转回。
 * 与 prepareInitialMessages 共享 UIMessage 路径 → 跨轮字节相等是结构性保证。
 */

import { type ModelMessage, type UIMessage } from "ai";

import { ContextLengthError } from "../errors";
import { computeBudget } from "./budget";
import { ROUND_UI_SPAN } from "./config";
import { toUIMessages } from "./model-to-ui";
import { countCurrentStepInputTokens } from "./step-input";
import { applyStageRestorationAllRounds, summarize } from "./tiers/segment";
import { applyToolRestoration, compactTools, dropTools } from "./tiers/tool";
import type { CompactionDeps, CompactResult, CrEntry, RoundReplacement, StepCompactorState } from "./types";
import { estimateTokens, toModelMessages } from "./utils/messages";

// ============================================================================
// 公开 API
// ============================================================================

/**
 * 创建 prepareStep 用的步骤内压缩函数。
 *
 * 封装本轮压缩状态 + roundReplacements；暴露 `apply()` + 状态读取 getter
 * （供 finalizeRound 持久化 checkpoint）。
 */
export function createStepCompactor(
  deps: CompactionDeps,
  summarizedRoundCount: number,
  roundReplacements: RoundReplacement[],
) {
  const state: StepCompactorState = {
    deps,
    summarizedRoundCount,
    // Tier Cr：precompute 池（freeze 防构造后被调用方 mutate）+ runtime（counter + entries）
    roundReplacements: Object.freeze([...roundReplacements]) as readonly RoundReplacement[],
    roundCompaction: { appliedCount: 0, applied: new Set() },
    // Tier Ct：工具压缩
    toolCompaction: { applied: new Set(), totalReduction: 0 },
    // Tier Cs：段级 LLM 摘要 + 冷却
    stageCompaction: { applied: new Set(), cooldown: { lastSummaryTokens: 0 } },
  };

  const log = deps.logger.child({ module: "step-compactor" });

  return {
    /**
     * 对 compact() 算法的薄包装：保同签名 `(messages) => CompactResult`，多一层错误兜底。
     *
     * 错误处理策略：
     *   - **`ContextLengthError`（D2）**：透传给 agent 主循环，
     *     主循环可决定终止 round / 切大窗口模型 / 提示用户。
     *   - **其他 throw**：降级到"raw messages + 保 cache 边界"，不污染外层 agent run。
     *     适用于 LLM 临时故障 / sandbox I/O 错误等可恢复场景。
     */
    apply: (messages: ModelMessage[]): Promise<CompactResult> =>
      compact(messages, state).catch((error) => {
        // D2：context overflow 必须透传，agent 主循环负责处理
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
      }),
    /** 运行时激活的 RoundReplacement 数（round 层 index，等于 roundCompaction.appliedCount）*/
    get roundCompactedCount(): number {
      return state.roundCompaction.appliedCount;
    },
    /** 本轮压缩过的 toolCallId 列表（tool 层 index） */
    get compactedToolIds(): string[] {
      return Array.from(state.toolCompaction.applied);
    },
    /** 本轮应用过 stage 摘要的 anchorToolCallId 列表（stage 层 index） */
    get compactedStageIds(): string[] {
      return Array.from(state.stageCompaction.applied);
    },
    /**
     * 本轮应用过 Cr 整轮折叠的 entries（round 层 index）。
     * 当前持久化路径主要走 `roundCompaction.appliedCount` 计数；entry 序列化未启用。
     */
    get compactedRoundEntries(): readonly CrEntry[] {
      return Array.from(state.roundCompaction.applied);
    },
  };
}

// ============================================================================
// compact() 主循环
// ============================================================================

/**
 * 步骤内压缩入口（UIMessage 层流水线）。
 *
 *   Phase 0  早路径：无 replay state 且未超预算 → 直接透传 raw（保引用相等）
 *   Phase 1  Replay：toUIMessages → 重放历史 Cr/Ct/Cs 决策
 *   Phase 2  Budget check：current_step_input vs budget
 *   Phase 3  Tier Ct → Phase 4 Tier Cs → Phase 5 Tier Cr → Phase 6/7 Tier D (D1 drop / D2 throw)
 *
 * Cr/Ct/Cs 全程在 UIMessage 上做；唯一 toModelMessages 在 Phase 2 token 计算 + packResult 出口。
 */
export async function compact(allMessages: ModelMessage[], state: StepCompactorState): Promise<CompactResult> {
  const { deps, roundReplacements } = state;
  const log = deps.logger.child({ module: "step-compactor" });
  // trigger 用 budget，stop 用 target（hysteresis 防颠簸）
  const { budget, target, wEff } = computeBudget(deps);

  // ── Phase 0: 早路径——空 state + 未超预算时直接透传 raw（避免 toUIMessages 恒等转换 allocation）
  const hasReplayState =
    state.roundCompaction.appliedCount > 0 ||
    state.toolCompaction.applied.size > 0 ||
    state.stageCompaction.applied.size > 0;
  if (!hasReplayState) {
    const tokens0 = estimateCurrentStepInputTokens(allMessages, state, log);
    if (tokens0 < budget) return packResultModel(state, allMessages);
  }

  // ── Phase 1: 重放所有历史决策 ────────────────────────────────
  let ui = await replayAllUI(allMessages, state);

  // ── Phase 2: 预算判断（replayedModel 是当前形态——精确路径扫尾部，兜底路径估全量）──
  const replayedModel = await toModelMessages(ui);
  let currentTokens = estimateCurrentStepInputTokens(replayedModel, state, log);

  if (currentTokens < budget) return packResultModel(state, replayedModel);

  log.info("compaction.step_triggered", {
    taskId: deps.taskId,
    currentTokens,
    budget,
    target,
    wEff,
    overBudget: currentTokens - budget,
    appliedCrCount: state.roundCompaction.appliedCount,
    totalReplacements: roundReplacements.length,
  });

  // tier 顺序（按信息损失递增）：Ct → Cs → Cr → D。
  // 每 tier 内 / 跨 tier 切换 stop 用 target（hysteresis）；D-tier 用 budget（到 budget 即放行）。

  // ── Phase 3: Tier Ct —— 工具压缩 ──────────────────────────
  const prefixLen = prefixEnd(state);
  let uiPending = ui.slice(prefixLen);
  if (uiPending.length === 0) return packResultModel(state, replayedModel);

  // Cs 需要 raw pending 的 ModelMessage 形态供 offload 落盘
  const pendingModel0 = await toModelMessages(uiPending);
  const uiPendingBeforeCt = uiPending; // summarize 的 original 输入

  const tokensBeforeTool = currentTokens;
  const toolResult = await compactTools(uiPending, deps, state.toolCompaction, currentTokens, budget);
  uiPending = toolResult.result;
  currentTokens = toolResult.tokensAfter;

  if (tokensBeforeTool !== currentTokens) {
    log.info("compaction.tools_compacted", {
      taskId: deps.taskId,
      tokensBefore: tokensBeforeTool,
      tokensAfter: currentTokens,
      reduction: tokensBeforeTool - currentTokens,
      totalCompacted: state.toolCompaction.applied.size,
    });
  }

  if (currentTokens <= target) return packResultUI(state, ui, uiPending);

  // ── Phase 4: Tier Cs —— LLM 段摘要（stage-aware + linear cutoff） ─
  log.info("compaction.llm_summarize_triggered", {
    taskId: deps.taskId,
    currentTokens,
    budget,
    target,
    overBudget: currentTokens - budget,
  });
  uiPending = await summarize(uiPending, uiPendingBeforeCt, pendingModel0, state, currentTokens, target);

  // 仅在 message 数显著减少时重算 currentTokens（linear cutoff 折叠多条为一条 summary）。
  // stage 路径仅改 parts 不改条数 → 不重算，由下次 prepareStep 的 LLM 实测反映；
  // 代价：stage 已够时 Cr 会冗余激活一个 replacement（cache 命中零 LLM，可接受）。
  if (uiPending.length + 2 <= uiPendingBeforeCt.length) {
    currentTokens = estimateTokens(await toModelMessages(uiPending));
  }

  if (currentTokens <= target) return packResultUI(state, ui, uiPending);

  // ── Phase 5: Tier Cr —— 整轮折叠（precompute 反应式激活）──
  // K_RECENT_ROUNDS_RAW 保护已在 orchestrator 应用，replacements 天然不含被保护的 round。
  let crApplied = false;
  if (state.roundCompaction.appliedCount < roundReplacements.length) {
    const tokensBeforeCr = currentTokens;
    const activated = activateMoreRoundReplacements(ui, uiPending, state, currentTokens, target);
    ui = activated.ui;
    uiPending = activated.uiPending;
    currentTokens = activated.tokensAfter;
    crApplied = activated.activatedCount > 0;
    if (crApplied) {
      log.info("compaction.round_degraded", {
        taskId: deps.taskId,
        tokensBefore: tokensBeforeCr,
        tokensAfter: currentTokens,
        reduction: tokensBeforeCr - currentTokens,
        activatedCount: activated.activatedCount,
        appliedCrCount: state.roundCompaction.appliedCount,
      });
    }
    if (currentTokens <= target) return packResultUI(state, ui, uiPending);
  }

  // ── Phase 6: Tier D D1 —— 工具部件批量 drop ────────────────
  // 把所有未压 tool part 替换为固定 placeholder（节省比 > 90%）；piggyback 在 Ct 缓存机制上
  // （加入 state.applied + 写 .compact.json，下次 replayAllUI byte-identical）。stop 用 budget。
  if (currentTokens > budget) {
    const tokensBeforeDrop = currentTokens;
    const dropResult = await dropTools(uiPending, deps, state.toolCompaction, currentTokens, budget);

    if (dropResult.droppedCount > 0) {
      uiPending = dropResult.result;
      currentTokens = dropResult.tokensAfter;
      log.info("compaction.d_tier_drop_applied", {
        taskId: deps.taskId,
        droppedCount: dropResult.droppedCount,
        tokensBefore: tokensBeforeDrop,
        tokensAfter: currentTokens,
      });
    }
  }

  // ── Phase 7: Tier D D2 —— 硬失败（D1 后仍 > budget，理论不可能）──
  // 抛给 agent 主循环（task-orchestrator / chat-execution / agent-handler 用 isContextLengthError 识别）。
  if (currentTokens > budget) {
    log.warn("compaction.d_tier_unrecovered", {
      taskId: deps.taskId,
      currentTokens,
      budget,
      target,
      overBudget: currentTokens - budget,
      crApplied,
      appliedCrCount: state.roundCompaction.appliedCount,
      totalReplacements: roundReplacements.length,
    });
    throw new ContextLengthError(currentTokens, budget, target);
  }

  return packResultUI(state, ui, uiPending);
}

// ============================================================================
// 共享 helpers（envelope + tokens 估算）
// ============================================================================

/** 压缩前缀的 UIMessage 数（ROUND_UI_SPAN 不变量见 config.ts）。*/
function prefixEnd(state: StepCompactorState): number {
  return (state.summarizedRoundCount + state.roundCompaction.appliedCount) * ROUND_UI_SPAN;
}

/** 直传路径（Phase 0/2 早返回）。compactedPrefixEnd=-1 sentinel 表示首轮无压缩前缀。*/
function packResultModel(state: StepCompactorState, messages: ModelMessage[]): CompactResult {
  return { messages, compactedPrefixEnd: prefixEnd(state) - 1 };
}

/** UIMessage 出口路径：拼 ui 前缀 + uiPending → 唯一一次 toModelMessages。*/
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
 * 走得通走精确：从 closure state 读 `getLastStepTotalTokens()`，命中则调 leaf
 * `countCurrentStepInputTokens` 做精确加法。走不通走粗估：未注入 / throw 时兜底
 * `estimateTokens(messages)`。leaf（step-input.ts）是 `count`（确定性公式），本函数
 * 是 `estimate`（含路径选择 + 兜底，可能给出粗估）——动词差异即语义差异。
 *
 * `messages` 传"当前形态下要估算的 message 列表"——精确路径只看 post-last-assistant
 * tail（raw/replayed 在 tail 上 byte-identical，可任意），兜底路径用作全量估算
 * （应传 replayed 形态以避免高估前缀）。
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
// Phase 1: 重放（fallback + tool + stage）
// ============================================================================

/**
 * 幂等重放历史压缩决策。同一 raw + 同一 state → 输出字节一致。
 *
 * 顺序必须与原压缩一致：Round 替换 → tool（pending 内截断）→ stage（pending 内插入摘要）。
 */
async function replayAllUI(allMessages: ModelMessage[], state: StepCompactorState): Promise<UIMessage[]> {
  let ui = toUIMessages(allMessages);

  // (a) Round 层：按 count 从 ORIGINAL 位置重放
  ui = applyRoundReplacements(ui, state.roundReplacements, state.roundCompaction.appliedCount);

  const prefixUiCount = prefixEnd(state);
  if (ui.length <= prefixUiCount) return ui;

  // (b) Tool + stage：仅在 pending 区域重放（前缀是摘要消息，与 tool/stage 无关）
  const hasTools = state.toolCompaction.applied.size > 0;
  const hasStages = state.stageCompaction.applied.size > 0;
  if (!hasTools && !hasStages) return ui;

  let uiPending = ui.slice(prefixUiCount);

  if (hasTools) {
    uiPending = await applyToolRestoration(uiPending, state.toolCompaction.applied, state.deps);
  }
  if (hasStages) {
    uiPending = await applyStageRestorationAllRounds(uiPending, state.stageCompaction.applied, state.deps);
  }

  return [...ui.slice(0, prefixUiCount), ...uiPending];
}

// ============================================================================
// Phase 5: Tier 3 Cr —— 增量激活 replacement（precompute 反应式激活）
// ============================================================================

/**
 * 从当前 roundCompaction.appliedCount 起逐个激活更多 replacement，直到达 target 或用尽。
 *
 * 不重跑 `replayAllUI`（避免重转 toUIMessages + 重读 tool/stage 缓存 I/O）。基于 Phase 1 ui
 * 的 prefix + 当前 uiPending 拼出完整视图，applyRoundReplacements idempotent 重写。
 *
 * 每激活一个 replacement 加一条 CrEntry 进 state.roundCompaction.applied（持久化用）。
 */
function activateMoreRoundReplacements(
  ui: UIMessage[],
  uiPending: UIMessage[],
  state: StepCompactorState,
  currentTokens: number,
  target: number,
): { ui: UIMessage[]; uiPending: UIMessage[]; tokensAfter: number; activatedCount: number } {
  const { roundReplacements, roundCompaction } = state;
  let tokens = currentTokens;
  let activatedCount = 0;

  // 记录激活前的 prefix 边界（用于拼回当前完整视图）
  const oldPrefixUiCount = prefixEnd(state);

  // 从旧到新线性激活，直到达 target（hysteresis 停止）或用尽。
  while (roundCompaction.appliedCount < roundReplacements.length && tokens > target) {
    const replacement = roundReplacements[roundCompaction.appliedCount];

    roundCompaction.applied.add({
      id: `cr_round_${replacement.roundIndex}`,
      // 逐 R 压（first === last）。
      roundRange: { first: replacement.roundIndex, last: replacement.roundIndex },
      summaryMessage: replacement.assistantSummary,
      offloadPath: "",
    });

    tokens -= replacement.tokenReduction;
    roundCompaction.appliedCount += 1;
    activatedCount += 1;
  }

  if (activatedCount === 0) {
    return { ui, uiPending, tokensAfter: tokens, activatedCount };
  }

  // 拼回当前完整视图：旧 prefix（已有 Cr）+ 当前 uiPending（含 Ct/Cs 决策），
  // 然后用新 count 重新应用 Cr 替换（旧位 idempotent，新位首次 set）。
  const fullUi = [...ui.slice(0, oldPrefixUiCount), ...uiPending];
  const newUi = applyRoundReplacements(fullUi, state.roundReplacements, roundCompaction.appliedCount);
  const newUiPending = newUi.slice(prefixEnd(state));

  return { ui: newUi, uiPending: newUiPending, tokensAfter: tokens, activatedCount };
}

// ============================================================================
// 轮次降级：幂等 applyRoundReplacements（保留 U_raw，仅替换 A）
// ============================================================================

/**
 * 对 raw UIMessage[] 依次应用前 `count` 个 Round 替换。
 *
 * 保留 `roundStart` 位的 raw user，仅把 `roundStart + 1` 位的 raw assistant 替换为
 * `replacement.assistantSummary`。数组长度不变，索引稳定。
 *
 * 幂等：同一 (messages, count) 多次调用返回相等结构。不 mutate 入参。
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
