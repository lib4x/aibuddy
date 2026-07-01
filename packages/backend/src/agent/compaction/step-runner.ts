/**
 * 步骤内压缩编排 —— store-backed re-projection。
 *
 * agent loop 每步 prepareStep 调用。与旧版(内存 pending/applied Map + promote +
 * serialize/inFlightTurn 续命)不同,本版**无内存状态**:工具压缩态活在 `ToolCompactor`
 * 背后的 durable store(按 toolCallId)。每步从 raw 重投影:
 *
 *   Phase 0  ≤ trigger → 直接返回 raw(不压缩)。
 *   Phase 1  超 trigger → toUIMessages,按最老优先 `findCompactedPart` 把已存的压缩态换入,
 *            直到 ≤ stop(保近因 raw)。
 *   Phase 2  仍超 trigger → 最小 drop 兜底(oldest-first 占位)。
 *   Phase 3  仍超 trigger → throw ContextLengthError 给主循环。
 *
 * **跨步幂等**:AI SDK 6 每步都是 raw 态重拼;store 里的压缩态是确定性的,同一 raw + 同一 store
 * → 字节一致,稳定前缀天然 cache 友好。**跨 stream() 续命**:store durable,resume 直接重读,
 * 不再需要 serialize / inFlightTurn。
 */

import type { ModelMessage } from "ai";

import { ContextLengthError } from "../errors";
import { computeBudgetPolicy } from "./budget";
import type { ToolCompactor } from "./tool-compactor";
import { evictToBudget } from "./tool/evict-budget";
import type { CompactionDeps, CompactResult } from "./types";
import { estimateTokens, toModelMessages } from "./utils/messages";
import { toUIMessages } from "./utils/model-to-ui";

/**
 * 创建 prepareStep 用的步骤内压缩函数。
 *
 * `toolCompactor` 与 `createOnToolExecutionEnd` 共享同一实例 —— hook 在工具完成时
 * `compact()` 写 store(+ 暖内存缓存),本 runner 每步 `findCompactedPart()` 读回。
 */
export function createStepRunner(deps: CompactionDeps, toolCompactor: ToolCompactor) {
  const log = deps.logger.child({ module: "step-compactor" });
  let stepIndex = 0;

  return {
    apply: async (messages: ModelMessage[]): Promise<CompactResult> => {
      const currentStep = stepIndex++;
      try {
        return await compactStep(messages, deps, toolCompactor, log);
      } catch (error) {
        if (error instanceof ContextLengthError) throw error;
        // 任何其他失败 → 降级到 raw。
        log.error("compaction.step_compact_failed", { taskId: deps.taskId, stepIndex: currentStep, error });
        return { messages };
      }
    },
  };
}

// ============================================================================
// compact step
// ============================================================================

async function compactStep(
  allMessages: ModelMessage[],
  deps: CompactionDeps,
  toolCompactor: ToolCompactor,
  log: ReturnType<CompactionDeps["logger"]["child"]>,
): Promise<CompactResult> {
  const { trigger, stop, wEff, buffer } = computeBudgetPolicy(deps);

  // ── Phase 0: 早路径 ──────────────────────────────────────────────
  // chars/4 粗估即可:压缩态确定性 + max 兜底已无意义(prevStepTotalTokens 已废)。
  // 偏低风险由 trigger 与 stop 之间的 buffer 吸收。
  const tokens0 = estimateTokens(allMessages);
  if (tokens0 <= trigger) return { messages: allMessages };

  log.info("compaction.step_triggered", {
    taskId: deps.taskId,
    currentTokens: tokens0,
    trigger,
    stop,
    wEff,
    buffer,
    overBudget: tokens0 - trigger,
  });

  // ── Phases 1+2 via the shared reducer ───────────────────────────
  // Leg 1 swaps stored compacted forms toward `stop` (protect recent raw); Leg 2 drops
  // oldest tools toward `trigger`. evictToBudget counts the UIMessages directly via the
  // CJK-aware char heuristic, re-measuring after each leg so the second leg sees the
  // true post-swap count.
  const ui = toUIMessages(allMessages);
  //
  const result = await evictToBudget(ui, {
    swapTarget: stop,
    redline: trigger,
    toolCompactor,
    deps,
  });
  if (result.swappedCount > 0) {
    log.info("compaction.applied_stored", {
      taskId: deps.taskId,
      appliedCount: result.swappedCount,
      estTokensAfter: result.tokensAfter,
    });
  }

  // ── Phase 3: 硬失败 → 升级给主循环 ───────────────────────────────
  if (result.exhausted) {
    log.warn("compaction.unrecovered", { taskId: deps.taskId, currentTokens: result.tokensAfter, trigger, stop });
    throw new ContextLengthError(result.tokensAfter, trigger, stop);
  }

  return { messages: await toModelMessages(result.messages) };
}
