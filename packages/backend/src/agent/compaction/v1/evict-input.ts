/**
 * 约束 summarize 的输入 —— 在渲染进 summarize prompt 之前，把单个 turn 的 transcript reduce
 * 到一个按 COMPACTION 模型窗口大小设定的 token budget 内。
 *
 * 缘由：单个 turn 的 assistant 消息承载完整的多 step 轨迹（大量 tool call + text part）。
 * `formatTranscript` 的 per-tool-call 字符上限约束每个 part，但不约束总量，且 text part 在那里
 * 不设上限 —— 于是大 turn 仍可能超出 compaction 模型窗口，两级 summarize 都抛出，该 turn 的
 * 叙述便丢给启发式 floor。此处约束的是总量。
 *
 * 机制是共享的 `reduceToBudget`（与 in-loop step compactor 相同的两条腿）：先 swap 为持久的
 * 语义压缩 tool 形态，再 drop 最旧的 tool 输出。summarize 在其之上的策略：
 *   - 单 budget → `swapTarget === redline`。
 *   - `exhausted` 被吸收（从不抛出）：若某 turn 走完两条腿后仍超 budget（例如一个巨型 text
 *     part，无可 drop 的 tool），照样返回 reduce 后的 turn —— `formatTranscript` 的字符上限
 *     + `sanitizeForLLM` 是最终 floor，且 summarize 的启发式回退覆盖残余溢出。从不抛出
 *     （summarize 不变式）。
 *
 * `user` 消息从不触碰（它不携带 tool part）。
 */

import type { UIMessage } from "ai";

import type { ToolCompactionRepository } from "../../../repositories/tool-compaction-repository";
import { reduceToBudget } from "../tool/reduce-budget";
import { createToolCompactor } from "../tool/tool-compactor";
import type { CompactionDeps, Turn } from "../types";
import { estimateTokens } from "../utils/messages";

export interface EvictTurnResult {
  /** （可能被 reduce 的）turn —— `user` 始终不触碰。 */
  turn: Turn;
  /** 是否施加了 reduction（false ⇒ 该 turn 本就已容于 budget）。 */
  reduced: boolean;
  tokensBefore: number;
  tokensAfter: number;
}

/**
 * 对 `turn` 做 reduce，使其估算的 transcript 容于 `budgetTokens`。当它本就容得下时原样返回
 * （`reduced: false`）—— 这是常见路径。
 */
export async function evictTurnForSummary(
  deps: CompactionDeps,
  turn: Turn,
  budgetTokens: number,
  toolCompactionRepo: ToolCompactionRepository | undefined,
): Promise<EvictTurnResult> {
  // msgIdx 0 = user，1 = assistant。两者都计入度量，使 budget 反映完整 transcript；
  // 只有 assistant 携带 tool part，故只有它会被 reduce。
  const messages: UIMessage[] = [turn.user, turn.assistant];
  const before = estimateTokens(messages);
  if (before <= budgetTokens) {
    return { turn, reduced: false, tokensBefore: before, tokensAfter: before };
  }

  const result = await reduceToBudget(messages, {
    swapTarget: budgetTokens,
    redline: budgetTokens,
    seedTokens: before,
    toolCompactor: createToolCompactor(deps, toolCompactionRepo),
    deps,
  });

  return {
    turn: { user: turn.user, assistant: result.messages[1] as Turn["assistant"] },
    reduced: true,
    tokensBefore: before,
    tokensAfter: result.tokensAfter,
  };
}
