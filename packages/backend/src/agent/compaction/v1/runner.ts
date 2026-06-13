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
 *   Phase 2  仍超 trigger → 最小 drop 兜底(oldest-first 占位,无 S_{n-5} 保护)。
 *   Phase 3  仍超 trigger → throw ContextLengthError 给主循环。
 *
 * **跨步幂等**:AI SDK 6 每步都是 raw 态重拼;store 里的压缩态是确定性的,同一 raw + 同一 store
 * → 字节一致,稳定前缀天然 cache 友好。**跨 stream() 续命**:store durable,resume 直接重读,
 * 不再需要 serialize / inFlightTurn。
 */

import { isToolUIPart, type ModelMessage, type UIMessage } from "ai";

import { ContextLengthError } from "../../errors";
import type { ToolCompactor } from "../tool-compactor";
import type { CompactionDeps, CompactResult } from "../types";
import { estimateTokens, toModelMessages } from "../utils/messages";
import { toUIMessages } from "../utils/model-to-ui";
import { computeBudget } from "./budget";
import { type ToolPart } from "./tool/build-part";
import { measurePartSize } from "./tool/candidates";
import { dropTools } from "./tool/drop";

/**
 * 创建 prepareStep 用的步骤内压缩函数。
 *
 * `toolCompactor` 与 `createOnToolCallFinish` 共享同一实例 —— hook 在工具完成时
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
        // 任何其他失败 → 降级到 raw（buildTurnInput 已产出前缀,step-level 不贡献边界）。
        log.error("compaction.step_compact_failed", { taskId: deps.taskId, stepIndex: currentStep, error });
        return { messages, stablePrefixEnd: -1 };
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
  const { trigger, stop, wEff, buffer } = computeBudget(deps);

  // ── Phase 0: 早路径 ──────────────────────────────────────────────
  // chars/4 粗估即可:压缩态确定性 + max 兜底已无意义(prevStepTotalTokens 已废)。
  // 偏低风险由 trigger 与 stop 之间的 buffer 吸收。
  const tokens0 = estimateTokens(allMessages);
  if (tokens0 <= trigger) return { messages: allMessages, stablePrefixEnd: -1 };

  log.info("compaction.step_triggered", {
    taskId: deps.taskId,
    currentTokens: tokens0,
    trigger,
    stop,
    wEff,
    buffer,
    overBudget: tokens0 - trigger,
  });

  // ── Phase 1: 从 store 套用已存压缩态(最老优先,到 stop 为止) ──────
  let ui = toUIMessages(allMessages);
  const appliedResult = await applyStoredCompactions(ui, toolCompactor, tokens0, stop);
  ui = appliedResult.ui;
  if (appliedResult.appliedCount > 0) {
    log.info("compaction.applied_stored", {
      taskId: deps.taskId,
      appliedCount: appliedResult.appliedCount,
      estTokensAfter: appliedResult.tokensAfter,
    });
  }

  let model = await toModelMessages(ui);
  let currentTokens = estimateTokens(model);
  if (currentTokens <= trigger) return { messages: model, stablePrefixEnd: -1 };

  // ── Phase 2: 最小 drop 兜底(oldest-first,无保护) ────────────────
  const dropResult = await dropTools(ui, deps, currentTokens, trigger);
  if (dropResult.droppedCount > 0) {
    ui = dropResult.result;
    model = await toModelMessages(ui);
    currentTokens = estimateTokens(model);
  }

  // ── Phase 3: 硬失败 ─────────────────────────────────────────────
  if (currentTokens > trigger) {
    log.warn("compaction.unrecovered", { taskId: deps.taskId, currentTokens, trigger, stop });
    throw new ContextLengthError(currentTokens, trigger, stop);
  }

  return { messages: model, stablePrefixEnd: -1 };
}

// ============================================================================
// Phase 1 helper — apply stored compactions oldest-first
// ============================================================================

/**
 * 走 ui 的 assistant tool parts(最老优先),逐个 `findCompactedPart`;命中即换入压缩态,
 * 估算 tokens 递减,降到 ≤ stop 即停 → 保最近 raw。从 raw 起手 + store 确定性 → 字节稳定。
 */
async function applyStoredCompactions(
  ui: UIMessage[],
  toolCompactor: ToolCompactor,
  currentTokens: number,
  stop: number,
): Promise<{ ui: UIMessage[]; appliedCount: number; tokensAfter: number }> {
  let tokens = currentTokens;
  let appliedCount = 0;
  const next = [...ui];

  for (let mi = 0; mi < next.length && tokens > stop; mi++) {
    const msg = next[mi];
    if (msg.role !== "assistant") continue;

    let parts = msg.parts;
    let mutated = false;
    for (let pi = 0; pi < parts.length; pi++) {
      if (tokens <= stop) break;
      const part = parts[pi];
      if (!isToolUIPart(part)) continue;

      const compacted = await toolCompactor.findCompactedPart(part.toolCallId);
      if (!compacted) continue;

      const reduction = Math.max(0, Math.floor((measurePartSize(part as ToolPart) - measurePartSize(compacted)) / 4));
      if (!mutated) {
        parts = [...parts];
        mutated = true;
      }
      parts[pi] = compacted as typeof part;
      tokens -= reduction;
      appliedCount++;
    }
    if (mutated) next[mi] = { ...msg, parts } as UIMessage;
  }

  return { ui: next, appliedCount, tokensAfter: tokens };
}
