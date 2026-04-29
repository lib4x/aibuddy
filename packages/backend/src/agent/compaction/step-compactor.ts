/**
 * 步骤内压缩编排（Step Compactor）
 *
 * 作为 agent loop 每步 prepareStep 的回调，按 4-tier 顺序（信息损失递增）执行：
 *
 * Tier Ct — 工具压缩（compactTools，状态机 §7）
 *   按体积保护最新尾段（`budget × TOOL_KEEP_BUDGET_RATIO` 以内免压），
 *   单工具破硬顶（`budget × TOOL_HARD_CEILING_RATIO`）时无论新旧强制压缩
 *   主路径：每工具 `compact()` 钩子（LLM）；兜底（待实现）：结构化截断
 *
 * Tier Cs — 段级 LLM 摘要（summarize，状态机 §8.4.1）
 *   stage-aware 路径：write_todos 分组各自压缩
 *   linear cutoff 回退：无 stage 时按消息级 cutoff 整体摘要
 *
 * Tier Cr — 整轮折叠（applyCrCandidates + activateMoreCrCandidates，状态机 §8.4.4）
 *   orchestrator 在轮起点构建 crCandidates 池（每个 raw round 一条候选），按预算压力
 *   在 UIMessage 层切片激活——从最旧的 raw round 开始用 summary UIMessage 替换。
 *   零 LLM 调用（precompute 在 onFinish 已完成），降到预算以下即停。
 *
 * Tier D — drop 兜底（dropTools D1 + ContextLengthError D2，状态机 §8.4.5）
 *   D1：所有未压 tool 替换成固定 placeholder（无 LLM、必成功）
 *   D2：D1 仍不够 → 抛 ContextLengthError 给 agent 主循环
 *
 * ============================================================================
 * 跨步幂等重放（AI SDK 6 修复）
 * ============================================================================
 *
 * AI SDK 6 不把 prepareStep 返回的 messages 写回 responseMessages 累加器
 * （`dist/index.mjs:4219`/`:7109`——每步都是 [...initialMessages, ...responseMessages]
 * 重拼的 raw 态）。若把"已压缩"只存在 prepareStep 的返回值里，下一步 LLM 看到的
 * 又是 raw。
 *
 * 本文件 `compact()` 的设计是：每步前置**幂等重放**所有历史压缩决策
 *   - `appliedCrCount` 单调递增，每步从 raw stepMessages 重放前 N 个 Cr candidate
 *   - `toolCompactionState.applied` / `stageState.applied` 从 `.compact.json` / `.stage.json`
 *     缓存按 id 重放回压缩态
 * 然后再决定是否需要新的压缩（提升 appliedCrCount / 新 tool / 新 LLM 摘要）。
 *
 * **UIMessage 层回放**：Phase 1 Replay 入口先 `toUIMessages` 转成 UIMessage[]，三层
 * 还原 (Cr/Ct/Cs) 全程在 UIMessage 上做，最末端一次 `toModelMessages` 转回 AI SDK 形态。
 * 这样跨轮次（prepareInitialMessages → 下一轮 first prepareStep）共享同样的 UIMessage 处理路径，
 * 字节相等是结构性保证。
 */

import { type ModelMessage, type UIMessage } from "ai";

import { computeBudget } from "./budget";
import { toUIMessages } from "./model-to-ui";
import { countCurrentStepInput } from "./step-input";
import { ContextLengthError } from "./tiers/drop";
import { applyStageRestorationAllRounds, summarize } from "./tiers/segment";
import { applyToolRestoration, compactTools, dropTools } from "./tiers/tool";
import type { CompactionDeps, CompactResult, CrCandidate, CrEntry, StepCompactorState } from "./types";
import { countTokens, toModelMessages } from "./utils";

// ============================================================================
// 公开 API
// ============================================================================

/**
 * 创建 prepareStep 用的步骤内压缩函数。
 *
 * 封装本轮压缩状态（cooldown / Ct / Cs / Cr indexes）+ crCandidates（从 prepareInitialMessages
 * 传入），返回的对象暴露：
 *   - `apply(messages)`：每步前置压缩入口，`compact()` 的薄包装 + 错误兜底
 *   - `roundCompactedCount` / `compactedToolIds` / `compactedStageIds` / `compactedRoundEntries`：
 *     本轮压缩状态读取器，用于 finalizeRound 持久化 checkpoint
 *
 * 跨步压缩三级（compact 主循环依次执行）：
 *   ① 滑动降级：raw round → RoundSummary（零 LLM 调用，从旧到新逐个激活 Cr candidate）
 *   ② 工具截断：旧 tool parts 通过 ServerToolConfig.compact 压缩
 *   ③ LLM 摘要：当前轮 steps 超阈值时调用压缩 LLM 生成续写摘要
 */
export function createStepCompactor(deps: CompactionDeps, summarizedRoundCount: number, crCandidates: CrCandidate[]) {
  const state: StepCompactorState = {
    deps,
    summarizedRoundCount,
    // Tier Cr：precompute candidate 池（freeze 防构造后被调用方 mutate）
    crCandidates: Object.freeze([...crCandidates]) as readonly CrCandidate[],
    appliedCrCount: 0,
    // Tier Ct：工具压缩状态（状态机 §7）
    toolCompactionState: { applied: new Set(), totalReduction: 0 },
    // Tier Cs：段级 LLM 摘要状态
    stageState: { applied: new Set() },
    summarizationCooldown: { lastSummaryTokens: 0 },
    // Tier Cr：整轮折叠 entries 集（状态机 §8.4.4）
    roundCompactionState: { applied: new Set() },
  };

  const log = deps.logger.child({ module: "step-compactor" });

  return {
    /**
     * 对 compact() 算法的薄包装：保同签名 `(messages) => CompactResult`，多一层错误兜底。
     *
     * 错误处理策略：
     *   - **`ContextLengthError`（D2）**：透传给 agent 主循环（状态机 §8.4.5 spec），
     *     主循环可决定终止 round / 切大窗口模型 / 提示用户。
     *   - **其他 throw**：降级到"raw messages + 保 cache 边界"，不污染外层 agent run。
     *     适用于 LLM 临时故障 / sandbox I/O 错误等可恢复场景。
     */
    apply: (messages: ModelMessage[]): Promise<CompactResult> =>
      compact(messages, state).catch((error) => {
        // 状态机 §8.4.5 D2：context overflow 必须透传，agent 主循环负责处理
        if (error instanceof ContextLengthError) throw error;

        log.error("compaction.step_compact_failed", {
          taskId: deps.taskId,
          appliedCrCount: state.appliedCrCount,
          error,
        });
        return {
          messages,
          compactedPrefixEnd: state.summarizedRoundCount + state.appliedCrCount - 1,
        };
      }),
    /** 运行时激活的 Cr candidate 数（round 层 index，等于 appliedCrCount）*/
    get roundCompactedCount(): number {
      return state.appliedCrCount;
    },
    /** 本轮压缩过的 toolCallId 列表（tool 层 index） */
    get compactedToolIds(): string[] {
      return Array.from(state.toolCompactionState.applied);
    },
    /** 本轮应用过 stage 摘要的 anchorToolCallId 列表（stage 层 index） */
    get compactedStageIds(): string[] {
      return Array.from(state.stageState.applied);
    },
    /**
     * 本轮应用过 Cr 整轮折叠的 entries（round 层 index）。
     * 当前持久化路径主要走 `appliedCrCount` 计数；entry 序列化未启用。
     */
    get compactedRoundEntries(): readonly CrEntry[] {
      return Array.from(state.roundCompactionState.applied);
    },
  };
}

// ============================================================================
// compact() 主循环
// ============================================================================

/**
 * 步骤内压缩入口（UIMessage 层流水线）。
 *
 * 流程：
 *   1. Replay (UIMessage) — applyCrCandidates 按 appliedCrCount 重放；tool/stage 按 state 从缓存重放
 *   2. Budget check — lastUsage.totalTokens（上一步 LLM 实测）vs budget，未超 → 出口转 ModelMessage 返回
 *   3. Tier Ct (UIMessage) — 新 tool 压缩（compactTools 跳过已在 state.applied 的条目）
 *   4. Tier Cs (UIMessage) — LLM 段摘要（有冷却，stage-aware + linear cutoff）
 *   5. Tier Cr — 激活更多 Cr candidate（appliedCrCount++）
 *   6. Tier D D1 — 强制 drop tool（无 LLM placeholder）
 *   7. Tier D D2 — 硬失败 ContextLengthError
 *
 * **唯一边界转换**：Phase 2 token 计算 + 出口 packResult 时调用 toModelMessages。
 * Cr/Ct/Cs 全程在 UIMessage 上做，与 prepareInitialMessages.buildResult 对称。
 */
export async function compact(allMessages: ModelMessage[], state: StepCompactorState): Promise<CompactResult> {
  const { deps, crCandidates } = state;
  const log = deps.logger.child({ module: "step-compactor" });
  // 状态机 §1.3：trigger 用 budget，stop 用 target（hysteresis 防颠簸）
  const { budget, target, wEff } = computeBudget(deps);

  // ── Phase 0: 早路径优化 —— 无 replay state 且未超预算时直接透传 raw ─────
  // 当本轮尚未做任何 Cr/Ct/Cs 决策（首次或纯透传步），UIMessage 层 replay 是恒等变换
  // （toUIMessages→toModelMessages 双跳不产出新决策），白白付一次 allocation 成本。
  // 这里短路：empty state + 未超预算 → 直接返回 raw allMessages（保持引用相等）。
  // 一旦有任何 replay state 或预算压力 → 走完整 UIMessage 流水线。
  const hasReplayState =
    state.appliedCrCount > 0 || state.toolCompactionState.applied.size > 0 || state.stageState.applied.size > 0;
  if (!hasReplayState) {
    const tokens0 = countCurrentStepInputTokens(allMessages, allMessages, state, log);
    if (tokens0 < budget) return packResultModel(state, allMessages);
    // 超预算 → 走完整流水线（下面），currentTokens 复用 tokens0
  }

  // ── Phase 1: 重放所有历史决策（UIMessage 层）─────────────────
  let ui = await replayAllUI(allMessages, state);

  // ── Phase 2: 预算判断 ────────────────────────────────────────
  // token 计算需要 ModelMessage 形态作为 fallback 估算（getLastStepTotalTokens 未注入时）
  const replayedModel = await toModelMessages(ui);
  let currentTokens = countCurrentStepInputTokens(allMessages, replayedModel, state, log);

  // Trigger: 用 budget（"超过即触发"，状态机 §1.3）
  if (currentTokens < budget) return packResultModel(state, replayedModel);

  log.info("compaction.step_triggered", {
    taskId: deps.taskId,
    currentTokens,
    budget,
    target,
    wEff,
    overBudget: currentTokens - budget,
    appliedCrCount: state.appliedCrCount,
    totalCandidates: crCandidates.length,
  });

  // ──────────────────────────────────────────────────────────────────────────
  // 状态机 §8.4 tier 顺序（按信息损失递增）：Ct → Cs → Cr → D
  // 每 tier 内 stop 用 target（hysteresis）；跨 tier 切换也用 target
  // 最后 D-tier 兜底检查 budget（drop 后到 budget 即放行，不强求 target）
  // ──────────────────────────────────────────────────────────────────────────

  // ── Phase 3: Tier 1 Ct —— 工具压缩（UIMessage 层）─────────
  const prefixLen = prefixEnd(state);
  let uiPending = ui.slice(prefixLen);
  if (uiPending.length === 0) return packResultModel(state, replayedModel);

  // Cs 路径需要 raw pending 的 ModelMessage 形态供 offload 落盘（与原行为兼容）
  const pendingModel0 = await toModelMessages(uiPending);
  const uiPendingBeforeCt = uiPending; // summarize 的 original 输入

  const tokensBeforeTool = currentTokens;
  // compactTools 内部用 budget 算 hard ceiling、用 target 作 stop（hysteresis）
  const toolResult = await compactTools(uiPending, deps, state.toolCompactionState, currentTokens, budget);
  uiPending = toolResult.result;
  currentTokens = toolResult.tokensAfter;

  if (tokensBeforeTool !== currentTokens) {
    log.info("compaction.tools_compacted", {
      taskId: deps.taskId,
      tokensBefore: tokensBeforeTool,
      tokensAfter: currentTokens,
      reduction: tokensBeforeTool - currentTokens,
      totalCompacted: state.toolCompactionState.applied.size,
    });
  }

  // Stop: 用 target（跨 tier 切换条件，状态机 §1.3）
  if (currentTokens <= target) return packResultUI(state, ui, uiPending);

  // ── Phase 4: Tier 2 Cs —— LLM 段摘要（stage-aware + linear cutoff，UIMessage 层）
  log.info("compaction.llm_summarize_triggered", {
    taskId: deps.taskId,
    currentTokens,
    budget,
    target,
    overBudget: currentTokens - budget,
  });
  uiPending = await summarize(uiPending, uiPendingBeforeCt, pendingModel0, state, currentTokens, target);

  // currentTokens 仅在 message 数显著减少时重算（linear cutoff 的典型表现 —— 多消息折叠为
  // 一条 summary）。stage 路径仅改 parts 不改 message 数，currentTokens 不重算 —— 由下次
  // prepareStep 的 `getLastStepTotalTokens()`（LLM 实测）反映，状态机 §5 token 估算原则。
  // 代价：stage 路径下 Cs 已足够时 Tier Cr 会冗余激活一个 candidate（cache 命中、零 LLM），可接受。
  if (uiPending.length + 2 <= uiPendingBeforeCt.length) {
    currentTokens = countTokens(await toModelMessages(uiPending));
  }

  if (currentTokens <= target) return packResultUI(state, ui, uiPending);

  // ── Phase 5: Tier 3 Cr —— 整轮折叠（precompute candidate 反应式激活）──
  // 状态机 §8.4.4：Cr 在 Ct + Cs 都不够时介入。crCandidates 是 precompute 形态
  // （round-precompact 在 onFinish 预生成 RoundSummary，orchestrator 包装为 candidate），
  // activateMoreCrCandidates 反应式激活即 Cr 的核心。
  // K_RECENT_ROUNDS_RAW 保护已在 orchestrator.resolveRoundStatus / buildResult 应用，
  // 这里的 candidates 集合天然不含被保护的 round。
  let crApplied = false;
  if (state.appliedCrCount < crCandidates.length) {
    // Cr 在 raw allMessages 上重新激活（appliedCrCount 决定下一轮 replayAllUI 的还原态）。
    // Phase 3/4 的 Ct/Cs 决策已写入 state，下次 prepareStep 的 replayAllUI 会重新覆盖；
    // 本步 ui/uiPending 直接由 activateMoreCrCandidates 重算覆盖即可。
    const tokensBeforeCr = currentTokens;
    const activated = await activateMoreCrCandidates(allMessages, state, currentTokens, target);
    ui = activated.ui;
    currentTokens = activated.tokensAfter;
    crApplied = activated.activatedCount > 0;
    if (crApplied) {
      log.info("compaction.round_degraded", {
        taskId: deps.taskId,
        tokensBefore: tokensBeforeCr,
        tokensAfter: currentTokens,
        reduction: tokensBeforeCr - currentTokens,
        activatedCount: activated.activatedCount,
        appliedCrCount: state.appliedCrCount,
      });
      // Cr 重写了 ui 前缀，重新切分 pending（前缀长度变了，prefixEnd(state) 变大）
      uiPending = ui.slice(prefixEnd(state));
    }
    if (currentTokens <= target) return packResultUI(state, ui, uiPending);
  }

  // ── Phase 6: Tier 4 D-tier D1 —— 工具部件批量 drop（UIMessage 层）──────
  // 状态机 §8.4.5 D1 顶层 expandWithDrop：Ct + Cs + Cr 跑完仍 > budget 时，
  // 把所有未压 tool part 替换成固定 placeholder（节省比 > 90%），piggyback 在 Ct
  // 缓存机制上 —— 加入 state.applied + 写 .compact.json，下次 replayAllUI byte-identical。
  // stop 用 budget 而非 target（drop 是底线，到 budget 即放行）。
  if (currentTokens > budget) {
    const tokensBeforeDrop = currentTokens;
    const dropResult = await dropTools(uiPending, deps, state.toolCompactionState, currentTokens, budget);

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

  // ── Phase 7: Tier 4 D-tier D2 —— 硬失败 ──────────────────────────────
  // 状态机 §8.4.5 D2：D1 drop 后仍 > budget（理论不可能，placeholder 节省比 > 90%）
  // 抛 ContextLengthError 给 agent 主循环（task-orchestrator / chat-execution / desktop
  // agent-handler 都已用 isContextLengthError 识别并转结构化错误）。
  if (currentTokens > budget) {
    log.warn("compaction.d_tier_unrecovered", {
      taskId: deps.taskId,
      currentTokens,
      budget,
      target,
      overBudget: currentTokens - budget,
      crApplied,
      appliedCrCount: state.appliedCrCount,
      totalCandidates: crCandidates.length,
    });
    throw new ContextLengthError(currentTokens, budget, target);
  }

  return packResultUI(state, ui, uiPending);
}

// ============================================================================
// 共享 helpers（envelope + tokens 估算）
// ============================================================================

/** 当前压缩前缀边界 = round 摘要数 + 已激活 Cr candidate 数 */
function prefixEnd(state: StepCompactorState): number {
  return state.summarizedRoundCount + state.appliedCrCount;
}

/**
 * 构造 CompactResult envelope（ModelMessage 直传路径）。
 *
 * 仅用于 Phase 1/2 早返回路径：messages 已是 ModelMessage 形态（来自 toModelMessages(ui)），
 * 直接透传不做切片替换。
 *
 * `compactedPrefixEnd = prefixEnd - 1`（首轮 prefixEnd=0 → -1 sentinel "无压缩前缀"）。
 */
function packResultModel(state: StepCompactorState, messages: ModelMessage[]): CompactResult {
  return { messages, compactedPrefixEnd: prefixEnd(state) - 1 };
}

/**
 * 构造 CompactResult envelope（UIMessage 出口路径）。
 *
 * 把 ui 前缀（前 prefixEnd 条 summary 消息）与新 uiPending（Phase 3-6 处理后的 pending）
 * 拼接，做唯一一次 toModelMessages 边界转换 → CompactResult.messages。
 *
 * 这是 compact() 主体的"出口"路径：所有 tier 操作都在 UIMessage 上进行，到这里收口。
 */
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
 * 计算当前 step 的 LLM input token 数（状态机 §5）—— `countCurrentStepInput` 的 state-aware 包装。
 *
 *   current_step_input ≈ lastStepTotalTokens + tokens(pending_tool_results)
 *
 * 调用语境：本函数从 `compact()` 内部调用，而 `compact()` 由 prepareStep 触发 ——
 * "current step"即将发起 LLM call；lastStepTotalTokens 是上一 step 的 totalTokens。
 *
 * - `lastStepTotalTokens` 来自 `getLastStepTotalTokens()`（agent-round 在 onStepFinish 写；轮起点 seed 自 checkpoint）
 * - pending 增量由 `countCurrentStepInput` 倒序统计末尾消息（遇 assistant 即停）
 *
 * 兜底（getLastStepTotalTokens 未注入 / throw，纯单测路径）：全量 `countTokens(replayed)`。
 *
 * 命名与 `step-input.ts` 的 `countCurrentStepInput` / `countPendingInputTokens` 同族（"count*"）。
 * 本函数是带 state 读取 + fallback 的 wrapper；leaf 是纯函数 `countCurrentStepInput(rawMsgs, lastStepTotalTokens)`。
 */
function countCurrentStepInputTokens(
  rawMessages: ModelMessage[],
  replayed: ModelMessage[],
  state: StepCompactorState,
  log: { warn: (msg: string, meta?: Record<string, unknown>) => void },
): number {
  let lastStepTotalTokens: number | null = null;
  try {
    lastStepTotalTokens = state.deps.getLastStepTotalTokens?.() ?? null;
  } catch (err) {
    log.warn("compaction.get_context_tokens_failed", { taskId: state.deps.taskId, err });
  }
  return lastStepTotalTokens !== null ? countCurrentStepInput(rawMessages, lastStepTotalTokens) : countTokens(replayed);
}

// ============================================================================
// Phase 1: 重放（fallback + tool + stage）
// ============================================================================

/**
 * 幂等重放所有已记录的压缩决策（UIMessage 层）。
 *
 * 同一 raw stepMessages + 同一 state → 输出字节一致。
 *
 * 顺序必须与原压缩顺序一致：Cr candidate（round 层）→ tool（pending 内截断）→ stage（pending 内插入摘要）。
 *
 * **入口转换**：raw stepMessages（来自 AI SDK，ModelMessage 形态）→ UIMessage 后做三层还原；
 * 出口的 ModelMessage 转换在 packResultUI 里完成（出口仅一次）。
 */
async function replayAllUI(allMessages: ModelMessage[], state: StepCompactorState): Promise<UIMessage[]> {
  // 入口边界：raw ModelMessage → UIMessage（一次）
  let ui = toUIMessages(allMessages);

  // (a) Round 层：按 count 从 ORIGINAL 位置重放 Cr candidate
  ui = applyCrCandidates(ui, state.crCandidates, state.appliedCrCount);

  const effectiveSummarizedRoundCount = state.summarizedRoundCount + state.appliedCrCount;
  if (ui.length <= effectiveSummarizedRoundCount) return ui;

  // (b) Tool + stage 层：仅在 pending 区域上重放（前缀都是摘要消息，与 tool/stage 无关）
  const hasTools = state.toolCompactionState.applied.size > 0;
  const hasStages = state.stageState.applied.size > 0;
  if (!hasTools && !hasStages) return ui;

  let uiPending = ui.slice(effectiveSummarizedRoundCount);

  if (hasTools) {
    uiPending = await applyToolRestoration(uiPending, state.toolCompactionState.applied, state.deps);
  }
  if (hasStages) {
    uiPending = await applyStageRestorationAllRounds(uiPending, state.stageState.applied, state.deps);
  }

  return [...ui.slice(0, effectiveSummarizedRoundCount), ...uiPending];
}

// ============================================================================
// Phase 5: Tier 3 Cr —— 增量激活 candidate（precompute 反应式激活）
// ============================================================================

/**
 * 从当前 appliedCrCount 起逐个激活更多 Cr candidate，直到达 target 或用尽。
 *
 * 状态机 §8.4.4 Cr 反应式激活 + §8.4.7 precompute 整合：
 *   - crCandidates 是 round-precompact 在 onFinish 预生成的 RoundSummary（orchestrator 包装为 UIMessage）
 *   - K_RECENT_ROUNDS_RAW 保护已在 orchestrator.resolveRoundStatus / buildResult 应用
 *     —— 所以 candidates 集合天然不含被保护的 round
 *   - 本函数为每个被激活的 candidate 创建 CrEntry 加进 state.roundCompactionState.applied
 *     —— 当前持久化路径仍主要走 appliedCrCount 计数；entry 序列化未启用
 *
 * 每增量一次都 re-run replay，保证 ui 始终等价于"从 raw 一次性 replay 当前 count"。
 */
async function activateMoreCrCandidates(
  allMessages: ModelMessage[],
  state: StepCompactorState,
  currentTokens: number,
  target: number,
): Promise<{ ui: UIMessage[]; tokensAfter: number; activatedCount: number }> {
  const { crCandidates } = state;
  let tokens = currentTokens;
  let activatedCount = 0;

  // 从旧到新线性激活，直到达 target（hysteresis 停止）或用尽。
  while (state.appliedCrCount < crCandidates.length && tokens > target) {
    const cand = crCandidates[state.appliedCrCount];

    state.roundCompactionState.applied.add({
      id: `cr_round_${cand.roundIndex}`,
      // 逐 R 压（first === last，状态机 §8.4.4.3）。
      roundRange: { first: cand.roundIndex, last: cand.roundIndex },
      summaryMessage: cand.summaryUI,
      offloadPath: "", // CrCandidate 不携带；持久化整合时从 RoundSummary.offloadPath 取
    });

    tokens -= cand.tokenReduction;
    state.appliedCrCount += 1;
    activatedCount += 1;
  }

  // Re-run replay 得到与新 count 对应的 ui。即使本次零激活（理论上不可达，
  // 外层守卫已保证进入时必有激活空间），调用 replayAllUI 也是幂等的。
  const ui = await replayAllUI(allMessages, state);

  return { ui, tokensAfter: tokens, activatedCount };
}

// ============================================================================
// 轮次降级：幂等 applyCrCandidates（从 ORIGINAL 位置重放，delta 自推算）
// ============================================================================

/**
 * 对 raw UIMessage[] 依次应用前 `count` 个 Cr candidate。
 *
 * crCandidates 存的是 ORIGINAL 位置（prepareInitialMessages 时的 startUI，UIMessage 索引），
 * 每次应用会让后续 candidate 的原始位置与当前数组位置错开 `lengthUI - 1` = 1
 * （恒为 2 条 user+assistant 替换为 1 条 summary）。
 * 累计 delta，用 `adjustedStart = cand.startUI - cumulativeDelta` 定位。
 *
 * 幂等：同一 (messages, count) 多次调用返回相等结构。
 * 不 mutate 入参 messages / crCandidates。
 */
export function applyCrCandidates(
  messages: UIMessage[],
  candidates: readonly CrCandidate[],
  count: number,
): UIMessage[] {
  if (count <= 0 || candidates.length === 0) return messages;
  const effectiveCount = Math.min(count, candidates.length);

  let result = messages;
  let cumulativeDelta = 0;
  for (let i = 0; i < effectiveCount; i++) {
    const candidate = candidates[i];
    const adjustedStart = candidate.startUI - cumulativeDelta;
    result = [
      ...result.slice(0, adjustedStart),
      candidate.summaryUI,
      ...result.slice(adjustedStart + candidate.lengthUI),
    ];
    cumulativeDelta += candidate.lengthUI - 1;
  }
  return result;
}

// ============================================================================
// 仅为内部测试暴露 —— 不属于公开 API
// ============================================================================

export type { UIMessage };
