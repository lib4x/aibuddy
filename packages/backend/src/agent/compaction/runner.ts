/**
 * 步骤内压缩编排 —— step-level 压缩路径。
 *
 * agent loop 每步 prepareStep 调用,按信息损失递增执行 graceful degradation:
 *
 * precompact 工具压缩 —— `onToolCallFinish` 钩子在工具完成时把压缩态写入 pendingByCallId,
 * raw 仍在 messages、不入 prefix
 * promote 增量提升 pending → applied(offload raw,降 prefix 体积)
 * compact Step-time LLM compactTools fallback(关键路径)
 * drop Phase 5a/5b drop:5a 排除最后 N 个 tool 的候选;5b 击穿保护(last resort)
 * throw ContextLengthError → agent 主循环
 *
 * **跨步幂等重放**:AI SDK 6 不把 prepareStep 返回写回累加器,每步都是 raw 态重拼。
 * 所以每步 compact() 前置重放:tool 形态从 stepRunner 内存 byCallId Map 套用。
 *
 * 不做 turn-replace —— prefix 形态(decision context + R_{n-1} raw)由 buildLoopInput
 * 一次产出,step-level 只管 tool 维度。
 */

import { isToolUIPart, type ModelMessage, type UIMessage } from "ai";

import { ContextLengthError } from "../errors";
import { computeBudget } from "./budget";
import { PROTECTED_RECENT_TOOLS_DEFAULT } from "./config";
import { countCurrentStepInputTokens } from "./input-tokens";
import { buildCompactedToolPart, type ToolPart } from "./tool/build-part";
import { measurePartSize } from "./tool/candidates";
import { compactTools } from "./tool/compact";
import { dropTools } from "./tool/drop";
import { restoreFromMap } from "./tool/restore";
import type { CompactionDeps, CompactResult, StepRunnerState } from "./types";
import { estimateTokens, toModelMessages } from "./utils/messages";
import { toUIMessages } from "./utils/model-to-ui";

// ============================================================================
// 公开 API
// ============================================================================

/**
 * In-flight turn 的内存状态快照 —— 跨 `agent.stream()` 调用续命所需。
 *
 * **触发场景通用**:HITL pause / abort+resume / crash 重启 / 进程迁移 等。
 *
 * **wire format**:存储在 `task.metadata.inFlightTurn` jsonb;key `toolCompactions` 是
 * 持久化字段(applied tool 压缩 Map 的序列化形态),不能改 —— 已有 task 数据会读不到。
 *
 * 在 turn 自然完成时清空;in-flight 状态(stream 中断时)由 `finalizeTurn` 序列化。
 */
export interface InFlightTurnState {
  toolCompactions: Record<string, unknown>;
}

/**
 * 创建 prepareStep 用的步骤内压缩函数。
 *
 * `inFlightTurnState` 用于跨 `stream()` 调用续命:上一次 stream() 末序列化的 precompact map,
 * 新 stream() 起手时喂进 stepRunner 闭包。冷启动 / 新 turn 起手传 undefined。
 */
export function createStepRunner(deps: CompactionDeps, inFlightTurnState?: InFlightTurnState) {
  const state: StepRunnerState = {
    deps,
    // Precompact:工具压缩。inFlightTurnState.toolCompactions 是已 promote 应用的 sticky 形态
    // (in-flight 持久化时存的就是 applied),续命时恢复到 appliedByCallId。
    // pendingByCallId 永远从空开始 —— 中断期间未提升的预压结果不跨 loop 持久化,续命后
    // raw 仍在 messages,若预算紧 Phase 3 lazy 重压一次(成本:1 次便宜模型 LLM)。
    precompactState: {
      appliedByCallId: new Map(Object.entries(inFlightTurnState?.toolCompactions ?? {})),
      pendingByCallId: new Map(),
      savedTokens: 0,
    },
  };

  const log = deps.logger.child({ module: "step-compactor" });

  // 监控埋点 —— 跟踪 trigger 频率(buffer 大小是否合理的核心 metric)
  let stepIndex = 0;
  let lastTriggerStepIndex = -1;

  return {
    /**
     * 对 compact() 算法的薄包装:保同签名 `(messages) => CompactResult`,多一层错误兜底。
     *
     * 错误处理:
     * - **`ContextLengthError`** 透传给主循环
     * - **其他 throw** 降级到 raw messages + 保 cache 边界
     */
    apply: async (messages: ModelMessage[]): Promise<CompactResult> => {
      const currentStep = stepIndex++;
      const appliedSizeBefore = state.precompactState.appliedByCallId.size;
      // 失败回滚 snapshot
      const appliedSnapshot = new Map(state.precompactState.appliedByCallId);
      const pendingSnapshot = new Map(state.precompactState.pendingByCallId);
      const savedTokensSnapshot = state.precompactState.savedTokens;

      try {
        const result = await compact(messages, state);
        const triggered = state.precompactState.appliedByCallId.size > appliedSizeBefore;
        if (triggered) {
          log.info("cache.loop_compaction_event", {
            taskId: deps.taskId,
            stepIndex: currentStep,
            stepsSinceLastTrigger: lastTriggerStepIndex >= 0 ? currentStep - lastTriggerStepIndex : null,
            appliedDelta: state.precompactState.appliedByCallId.size - appliedSizeBefore,
            pendingSize: state.precompactState.pendingByCallId.size,
          });
          lastTriggerStepIndex = currentStep;
        }
        return result;
      } catch (error) {
        if (error instanceof ContextLengthError) throw error;

        // 回滚到 apply() 入口形态
        state.precompactState.appliedByCallId.clear();
        for (const [k, v] of appliedSnapshot) state.precompactState.appliedByCallId.set(k, v);
        state.precompactState.pendingByCallId.clear();
        for (const [k, v] of pendingSnapshot) state.precompactState.pendingByCallId.set(k, v);
        state.precompactState.savedTokens = savedTokensSnapshot;

        log.error("compaction.step_compact_failed", {
          taskId: deps.taskId,
          error,
          note: "state rolled back to apply() entry snapshot",
        });
        // prefix 由 buildLoopInput 一次产出,step-level 不再贡献前缀;stablePrefixEnd = -1
        return { messages, stablePrefixEnd: -1 };
      }
    },

    /**
     * Pending tool compaction Map(onToolCallFinish 写入路径)。
     *
     * onToolCallFinish 钩子在工具完成时**同步写 pending** .set(toolCallId, compactedPart);
     * raw 仍在 messages、未 offload。下一个 prepareStep 的 promotePending 按预算增量提升。
     */
    get toolCompactions(): Map<string, unknown> {
      return state.precompactState.pendingByCallId;
    },
    /** 已 promote 应用的 CompactedPart Map(每步 replay 套用的源)。 */
    get appliedToolCompactions(): Map<string, unknown> {
      return state.precompactState.appliedByCallId;
    },
    /** 本轮压缩过的 toolCallId 列表(applied + pending 合并;observability 用) */
    get precompactedIds(): string[] {
      return [...state.precompactState.appliedByCallId.keys(), ...state.precompactState.pendingByCallId.keys()];
    },
    /**
     * 序列化已 promote 的 applied Map → Record(写入 task.metadata.inFlightTurn.toolCompactions)。
     *
     * HITL pause 时由 finalizeTurn 调用;**pending 不持久化**(resume 后 raw 仍在 messages,
     * 必要时 Phase 3 lazy 重压)。turn 自然完成时 promoteAllPending 把 pending 全清空,
     * 此时序列化的就是本 turn 全量压缩态。
     */
    get serializedPrecompactMap(): Record<string, unknown> {
      return Object.fromEntries(state.precompactState.appliedByCallId);
    },
    /**
     * Turn 末把所有剩余 pending 全量 promote 到 applied + 调 toolDataStore.write offload raw。
     * 调用时机:turn 自然完成路径(非 HITL pause)。
     */
    promoteAllPending: async (assistantParts: readonly unknown[]): Promise<void> => {
      if (state.precompactState.pendingByCallId.size === 0) return;
      await promoteAllPendingImpl(state, deps, assistantParts);
    },
  };
}

// ============================================================================
// compact() 主循环
// ============================================================================

/**
 * 步骤内压缩入口(UIMessage 层流水线)。
 *
 * Phase 0 早路径:无 replay state 且 ≤ trigger → 直接返回 ModelMessage
 * Phase 1 Replay:toUIMessages → 套用 appliedByCallId(无 turn replace)
 * Phase 2 Budget check
 * Phase 1.5 promote pending → applied(增量,oldest first)
 * Phase 3 Tool compact(LLM)
 * Phase 5 Drop(5a 排除最后 N + 5b 击穿)
 * Phase 6 Throw ContextLengthError
 */
export async function compact(allMessages: ModelMessage[], state: StepRunnerState): Promise<CompactResult> {
  const { deps } = state;
  const log = deps.logger.child({ module: "step-compactor" });
  const { trigger, stop, wEff, buffer } = computeBudget(deps);

  // ── Phase 0: 早路径 ──────────────────────────────────────────────
  const hasReplayState = state.precompactState.appliedByCallId.size > 0;
  if (!hasReplayState) {
    const tokens0 = estimateCurrentStepInputTokens(allMessages, state, log);
    if (tokens0 <= trigger) return { messages: allMessages, stablePrefixEnd: -1 };
  }

  // ── Phase 1: Replay appliedByCallId 套用 ─────────────────────────
  const ui = await replayAllUI(allMessages, state);

  // ── Phase 2: 预算判断 ───────────────────────────────────────────
  const replayedModel = await toModelMessages(ui);
  let currentTokens = estimateCurrentStepInputTokens(replayedModel, state, log);

  if (currentTokens <= trigger) return { messages: replayedModel, stablePrefixEnd: -1 };

  log.info("compaction.step_triggered", {
    taskId: deps.taskId,
    currentTokens,
    trigger,
    stop,
    wEff,
    buffer,
    overBudget: currentTokens - trigger,
  });

  // 没有 turn 维度的 prefix,所有 ui 都是 pending(可压可 drop)
  let uiPending = ui;
  if (uiPending.length === 0) return { messages: replayedModel, stablePrefixEnd: -1 };

  // ── Phase 1.5: promote pending → applied(增量) ────────────────────
  if (state.precompactState.pendingByCallId.size > 0) {
    const tokensBeforePromote = currentTokens;
    const promoteResult = await promotePending(uiPending, state, deps, currentTokens, stop);
    if (promoteResult.promotedCount > 0) {
      uiPending = promoteResult.uiPending;
      currentTokens = promoteResult.tokensAfter;
      log.info("compaction.promote_pending", {
        taskId: deps.taskId,
        promotedCount: promoteResult.promotedCount,
        remainingPending: state.precompactState.pendingByCallId.size,
        tokensBefore: tokensBeforePromote,
        tokensAfter: currentTokens,
        reduction: tokensBeforePromote - currentTokens,
      });
      if (currentTokens <= stop) {
        const realTokens = await refreshCurrentTokens(uiPending);
        if (realTokens <= trigger) return packResultUI(uiPending);
        log.warn("compaction.phase_1_5_arithmetic_drift", {
          taskId: deps.taskId,
          arithmeticTokens: currentTokens,
          realTokens,
          stop,
          trigger,
        });
        currentTokens = realTokens;
      }
    }
  }

  // ── Phase 3: Tool compact(LLM) ──────────────────────────
  const tokensBeforeTool = currentTokens;
  const toolResult = await compactTools(uiPending, deps, state.precompactState, currentTokens, trigger, stop);
  uiPending = toolResult.result;
  currentTokens = toolResult.tokensAfter;

  if (tokensBeforeTool !== currentTokens) {
    log.info("compaction.tools_compacted", {
      taskId: deps.taskId,
      tokensBefore: tokensBeforeTool,
      tokensAfter: currentTokens,
      reduction: tokensBeforeTool - currentTokens,
      totalCompacted: state.precompactState.appliedByCallId.size,
    });
  }

  if (currentTokens <= stop) return packResultUI(uiPending);

  // ── Phase 5: Drop —— 5a(排除最后 N)+ 5b(击穿保护)─────────────
  if (currentTokens > trigger) {
    const tokensBeforeDrop = currentTokens;
    const protectedRecentN = deps.protectedRecentTools ?? PROTECTED_RECENT_TOOLS_DEFAULT;
    const dropResult = await dropTools(uiPending, deps, state.precompactState, currentTokens, trigger, {
      protectedRecentN,
    });
    if (dropResult.droppedCount > 0) {
      uiPending = dropResult.result;
      currentTokens = dropResult.tokensAfter;
      log.info("compaction.d_tier_drop_applied", {
        taskId: deps.taskId,
        droppedCount: dropResult.droppedCount,
        tokensBefore: tokensBeforeDrop,
        tokensAfter: currentTokens,
        breached: dropResult.breached,
      });
    }
  }

  // ── Phase 6: 硬失败 ─────────────────────────────────────────────
  if (currentTokens > trigger) {
    log.warn("compaction.d_tier_unrecovered", {
      taskId: deps.taskId,
      currentTokens,
      trigger,
      stop,
      overBudget: currentTokens - trigger,
    });
    throw new ContextLengthError(currentTokens, trigger, stop);
  }

  return packResultUI(uiPending);
}

// ============================================================================
// 共享 helpers
// ============================================================================

/** UIMessage 出口路径:唯一一次 toModelMessages。decision-log 不区分 prefix,所有消息都 pending。 */
async function packResultUI(uiPending: UIMessage[]): Promise<CompactResult> {
  const messages = await toModelMessages(uiPending);
  return { messages, stablePrefixEnd: -1 };
}

/**
 * Token tokenize fresh —— 用于 Phase 1.5 早返回前校验算术变量。
 * 算术(estimate token reduction)偏乐观时可能算到 ≤ stop 但真 tokens > stop,
 * 漏判会让 Phase 3/5/6 漏掉守门。
 */
async function refreshCurrentTokens(uiPending: UIMessage[]): Promise<number> {
  const model = await toModelMessages(uiPending);
  return estimateTokens(model);
}

/**
 * 当前 step 的 LLM input tokens —— best-effort 估算。
 *
 * 走得通走精确:从 closure state 读 `getPrevStepTotalTokens()`,命中则用
 * `countCurrentStepInputTokens` 做加法。未命中走粗估 `estimateTokens(messages)`。
 */
function estimateCurrentStepInputTokens(
  messages: ModelMessage[],
  state: StepRunnerState,
  log: { warn: (msg: string, meta?: Record<string, unknown>) => void },
): number {
  let prevStepTotalTokens: number | null = null;
  try {
    prevStepTotalTokens = state.deps.getPrevStepTotalTokens?.() ?? null;
  } catch (err) {
    log.warn("compaction.get_context_tokens_failed", { taskId: state.deps.taskId, err });
  }
  if (prevStepTotalTokens === null) return estimateTokens(messages);
  // Conservative dual-check: precise method (prev + pending diff) can
  // under-estimate if prev_total didn't capture the full prefix (e.g., the
  // last step returned an undercounted usage, or a HITL injection happened
  // between steps without a refresh). Raw estimateTokens(messages) is
  // independent — take the larger so we never UNDER-trigger compaction.
  // Over-triggering is the safe direction (wastes work, doesn't ship over-budget).
  const precise = countCurrentStepInputTokens(messages, prevStepTotalTokens);
  const rawEstimate = estimateTokens(messages);
  return Math.max(precise, rawEstimate);
}

// ============================================================================
// Phase 1: 重放(tool precompact only — turn-replace 在 decision-log 已删除)
// ============================================================================

/**
 * 幂等重放历史压缩决策。同一 raw + 同一 state → 输出字节一致。
 * 只重放 tool 维度(appliedByCallId);turn-replace 概念已删除。
 */
async function replayAllUI(allMessages: ModelMessage[], state: StepRunnerState): Promise<UIMessage[]> {
  const ui = toUIMessages(allMessages);

  // pendingByCallId 不入 prefix —— Eager Compute + Lazy Apply 设计:预压结果先 stash,
  // 等 Phase 1.5 按预算决定是否升级到 applied 才生效。pending 阶段 model 看 raw。
  if (state.precompactState.appliedByCallId.size === 0) return ui;

  return restoreFromMap(ui, state.precompactState.appliedByCallId);
}

// ============================================================================
// Phase 1.5 — promote pending → applied(增量,oldest first)
// ============================================================================

/**
 * 单步 Phase 1.5:pendingByCallId 按 insertion order(chronological 最老优先)逐个升级到
 * appliedByCallId,每次升级:
 * 1. 找到对应 ToolPart raw input/output(在 uiPending 里)
 * 2. 调 deps.toolDataStore.write 落 raw(获取 retrieval ref)
 * 3. 用 ref 重建 compactedPart(注入 _offloadPath)
 * 4. appliedByCallId.set / pendingByCallId.delete
 * 5. 套用到 uiPending、tokens -= savedDelta(estimate)
 * 6. 若 tokens ≤ stop → break 保留剩余 pending raw
 */
async function promotePending(
  uiPending: UIMessage[],
  state: StepRunnerState,
  deps: CompactionDeps,
  currentTokens: number,
  stop: number,
): Promise<{ uiPending: UIMessage[]; tokensAfter: number; promotedCount: number }> {
  const { pendingByCallId, appliedByCallId } = state.precompactState;
  if (pendingByCallId.size === 0) {
    return { uiPending, tokensAfter: currentTokens, promotedCount: 0 };
  }

  let tokens = currentTokens;
  let messages = uiPending;
  let promotedCount = 0;

  for (const [toolCallId, pendingPart] of [...pendingByCallId.entries()]) {
    if (tokens <= stop) break;

    const promoted = await promoteOneEntry(messages, toolCallId, pendingPart, deps);
    if (!promoted) {
      pendingByCallId.delete(toolCallId);
      continue;
    }

    appliedByCallId.set(toolCallId, promoted.compactedPart);
    pendingByCallId.delete(toolCallId);
    state.precompactState.savedTokens += promoted.tokenReduction;
    tokens -= promoted.tokenReduction;
    messages = promoted.nextMessages;
    promotedCount++;
  }

  return { uiPending: messages, tokensAfter: tokens, promotedCount };
}

/**
 * Turn 末统一全量 promote(不看预算)—— captureCheckpoint 在 turn 自然完成路径调用。
 *
 * 与单步 promotePending 的差异:
 * - 不看 tokens(全量,无 break)
 * - **不更新 messages** —— turn 末只需把 pending entries 落到 applied + offload raw
 * - **输入是 assistantParts 扁平数组**,不是完整 messages
 *
 * 失败容忍:offload 写失败仍 promote(applied 里有 compactedPart 就行)。
 */
async function promoteAllPendingImpl(
  state: StepRunnerState,
  deps: CompactionDeps,
  assistantParts: readonly unknown[],
): Promise<void> {
  const { pendingByCallId, appliedByCallId } = state.precompactState;
  if (pendingByCallId.size === 0) return;

  // 建 toolCallId → raw part 反查 map
  const rawByCallId = new Map<string, { input: unknown; output: unknown }>();
  for (const part of assistantParts) {
    if (!isToolUIPart(part as never)) continue;
    const p = part as { toolCallId?: string; input?: unknown; output?: unknown; state?: string };
    if (typeof p.toolCallId !== "string") continue;
    rawByCallId.set(p.toolCallId, {
      input: p.input,
      output: p.state === "output-available" ? p.output : undefined,
    });
  }

  // 并发执行 + 顺序写入
  const entries = [...pendingByCallId.entries()];
  let nextIdx = 0;
  const results: Array<
    | { toolCallId: string; outcome: "promoted"; compactedPart: ToolPart; tokenReduction: number }
    | { toolCallId: string; outcome: "skip" }
    | undefined
  > = new Array(entries.length);

  async function worker() {
    while (true) {
      const i = nextIdx++;
      if (i >= entries.length) break;
      const [toolCallId, pendingPart] = entries[i];
      try {
        const raw = rawByCallId.get(toolCallId);
        if (!raw) {
          deps.logger.warn("compaction.promote_skip_raw_missing", { taskId: deps.taskId, toolCallId });
          results[i] = { toolCallId, outcome: "skip" };
          continue;
        }

        const pendingType = (pendingPart as { type?: string }).type;
        if (typeof pendingType !== "string" || !pendingType.startsWith("tool-")) {
          deps.logger.warn("compaction.promote_skip_malformed_pending", {
            taskId: deps.taskId,
            toolCallId,
            actualType: pendingType,
          });
          results[i] = { toolCallId, outcome: "skip" };
          continue;
        }
        const toolName = pendingType.slice("tool-".length);

        if (raw.output === undefined) {
          deps.logger.warn("compaction.promote_skip_no_output", { taskId: deps.taskId, toolCallId });
          results[i] = { toolCallId, outcome: "skip" };
          continue;
        }

        const rawPartStub: ToolPart = {
          type: pendingType as `tool-${string}`,
          toolCallId,
          toolName,
          state: "output-available",
          input: raw.input,
          output: raw.output,
        } as unknown as ToolPart;

        const built = await buildAppliedToolPart(rawPartStub, pendingPart, deps);
        results[i] = {
          toolCallId,
          outcome: "promoted",
          compactedPart: built.compactedPart,
          tokenReduction: built.tokenReduction,
        };
      } catch (error) {
        deps.logger.warn("compaction.promote_entry_failed", { taskId: deps.taskId, toolCallId, error });
        results[i] = { toolCallId, outcome: "skip" };
      }
    }
  }

  const concurrency = Math.min(4, entries.length);
  await Promise.all(Array.from({ length: concurrency }, () => worker()));

  let promotedCount = 0;
  for (const r of results) {
    if (!r) continue;
    if (r.outcome === "promoted") {
      appliedByCallId.set(r.toolCallId, r.compactedPart);
      state.precompactState.savedTokens += r.tokenReduction;
      promotedCount++;
    }
    pendingByCallId.delete(r.toolCallId);
  }

  if (promotedCount > 0) {
    deps.logger.info("compaction.promote_all_pending_turn_end", {
      taskId: deps.taskId,
      promotedCount,
      skippedCount: results.length - promotedCount,
      totalApplied: appliedByCallId.size,
    });
  }
}

/**
 * 单条 pending entry 的升级:落 raw 沙箱 + 用 buildCompactedToolPart 重建 compactedPart
 * (注入 `_offloadPath` + `_compacted` 文本)+ 套用到 messages。
 */
async function promoteOneEntry(
  messages: UIMessage[],
  toolCallId: string,
  pendingPart: unknown,
  deps: CompactionDeps,
): Promise<{ compactedPart: unknown; tokenReduction: number; nextMessages: UIMessage[] } | null> {
  const location = findToolPartByCallId(messages, toolCallId);
  if (!location) return null;
  const { msgIdx, partIdx, rawPart } = location;

  const result = await buildAppliedToolPart(rawPart, pendingPart, deps);
  return {
    compactedPart: result.compactedPart,
    tokenReduction: result.tokenReduction,
    nextMessages: applyPartReplacement(messages, msgIdx, partIdx, result.compactedPart),
  };
}

/**
 * 把 pending 形态的 tool part 组装成 **applied** 形态。
 *
 * 副作用是 `toolDataStore.write`(落 raw 沙箱)+ 调用 buildCompactedToolPart 注入 `_offloadPath`
 * + 用 `measurePartSize` 对称度量 tokenReduction。
 *
 * **总是返回**(toolDataStore.write 失败时 ref=null,compactedPart 仍构造完整)。
 */
async function buildAppliedToolPart(
  rawPart: ToolPart,
  pendingPart: unknown,
  deps: CompactionDeps,
): Promise<{ compactedPart: ToolPart; tokenReduction: number }> {
  const hasOutput = rawPart.state === "output-available";
  const rawInput = "input" in rawPart ? rawPart.input : undefined;
  const rawOutput = hasOutput ? rawPart.output : undefined;

  let ref: string | null;
  try {
    ref = await deps.toolDataStore.write(
      rawPart.toolCallId,
      JSON.stringify({ input: rawInput, output: rawOutput }, null, 2),
    );
  } catch (error) {
    deps.logger.warn("compaction.promote_offload_failed", {
      taskId: deps.taskId,
      toolCallId: rawPart.toolCallId,
      error,
    });
    ref = null;
  }

  const pendingTyped = pendingPart as { input?: unknown; output?: unknown };
  const compactedPart = buildCompactedToolPart(rawPart, {
    input: pendingTyped.input as Record<string, unknown> | undefined,
    output: pendingTyped.output as Record<string, unknown> | undefined,
    ...(ref != null && { _offloadPath: ref }),
  });

  const beforeSize = measurePartSize(rawPart);
  const afterSize = measurePartSize(compactedPart);
  const tokenReduction = Math.max(0, Math.floor((beforeSize - afterSize) / 4));

  return { compactedPart, tokenReduction };
}

interface ToolPartLocation {
  msgIdx: number;
  partIdx: number;
  rawPart: ToolPart;
}

function findToolPartByCallId(messages: UIMessage[], toolCallId: string): ToolPartLocation | null {
  for (let msgIdx = 0; msgIdx < messages.length; msgIdx++) {
    const msg = messages[msgIdx];
    if (msg.role !== "assistant") continue;
    for (let partIdx = 0; partIdx < msg.parts.length; partIdx++) {
      const part = msg.parts[partIdx];
      if (!isToolUIPart(part)) continue;
      if (part.toolCallId === toolCallId) {
        return { msgIdx, partIdx, rawPart: part as ToolPart };
      }
    }
  }
  return null;
}

function applyPartReplacement(messages: UIMessage[], msgIdx: number, partIdx: number, newPart: unknown): UIMessage[] {
  return messages.map((msg, i) => {
    if (i !== msgIdx) return msg;
    if (msg.role !== "assistant") return msg;
    const newParts = msg.parts.map((p, j) => (j === partIdx ? (newPart as typeof p) : p));
    return { ...msg, parts: newParts } as UIMessage;
  });
}
