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
 * **跨步幂等**:AI SDK 7 每步都是 raw 态重拼;store 里的压缩态是确定性的,同一 raw + 同一 store
 * → 字节一致,稳定前缀天然 cache 友好。**跨 stream() 续命**:store durable,resume 直接重读,
 * 不再需要 serialize / inFlightTurn。
 */

import type { ModelMessage } from "ai";

import { getLogger, type Logger } from "../../logger";
import { ContextLengthError } from "../errors";
import type { BudgetPolicy } from "./budget";
import { reduceToBudget } from "./tool/reduce-budget";
import type { ToolCompactor } from "./tool/tool-compactor";
import type { CompactionDeps } from "./types";
import { estimateTokens, toModelMessages } from "./utils/messages";
import { toUIMessages } from "./utils/model-to-ui";

const log = getLogger("step-compactor");

/**
 * 创建 prepareStep 用的步骤内压缩函数。
 *
 * `toolCompactor` 与 `createOnToolExecutionEnd` 共享同一实例 —— hook 在工具完成时
 * `compact()` 写 store(+ 暖内存缓存),本 runner 每步 `findCompactedPart()` 读回。
 */
export function createStepRunner(deps: CompactionDeps, toolCompactor: ToolCompactor, budgetPolicy: BudgetPolicy) {
  let stepIndex = 0;

  return {
    apply: async (messages: ModelMessage[]): Promise<{ messages: ModelMessage[]; savedTokens: number }> => {
      const currentStep = stepIndex++;
      try {
        return await compactStep(messages, deps, toolCompactor, log, budgetPolicy);
      } catch (error) {
        if (error instanceof ContextLengthError) throw error;
        // 任何其他失败 → 降级到 raw。
        log.error("compaction.step_compact_failed", { taskId: deps.taskId, stepIndex: currentStep, error });
        return { messages, savedTokens: 0 };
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
  log: Logger,
  budgetPolicy: BudgetPolicy,
): Promise<{ messages: ModelMessage[]; savedTokens: number }> {
  const { trigger, stop, wEff, buffer } = budgetPolicy;

  // ── Phase 0: 早路径 ──────────────────────────────────────────────
  // chars/4 粗估即可:压缩态确定性 + max 兜底已无意义(prevStepTotalTokens 已废)。
  // 偏低风险由 trigger 与 stop 之间的 buffer 吸收。
  const tokens0 = estimateTokens(allMessages);
  if (tokens0 <= trigger) return { messages: allMessages, savedTokens: 0 };

  log.info("compaction.step_triggered", {
    taskId: deps.taskId,
    currentTokens: tokens0,
    trigger,
    stop,
    wEff,
    buffer,
    overBudget: tokens0 - trigger,
  });

  // ── Phases 1+2:经由共享 reducer ──────────────────────────────
  // Leg 1 把已存的压缩态向 `stop` 换入(保护近因 raw);Leg 2 把最老的工具向 `trigger` drop。
  // reduceToBudget 用 CJK 感知的字符启发式直接对 UIMessages 计数,每个 leg 后重新度量,
  // 使第二个 leg 看到换入后的真实计数。
  const ui = toUIMessages(allMessages);
  const result = await reduceToBudget(ui, {
    swapTarget: stop,
    redline: trigger,
    toolCompactor,
    deps,
  });
  if (result.swappedCount > 0) {
    log.info("compaction.stored_applied", {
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

  return { messages: await toModelMessages(result.messages), savedTokens: Math.max(0, tokens0 - result.tokensAfter) };
}
