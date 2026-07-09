/**
 * reduceToBudget —— 通过"卸掉工具输出体积"来腾 token 预算的共享机制。in-loop step compactor
 * 和跨轮 summarization 都用它;两条腿的逻辑只此一份,调用方的差异全是它们各自的策略,不在本文件分支。
 *
 * 命名:`reduce` 是"把尺寸压下来"的上位词,同时覆盖下面两条腿(不像 `evict` 只描述第二条 drop 腿)。两条腿:
 *   Leg 1 swap —— 把有持久压缩态(`findCompactedPart`,循环内按 toolCallId 写好)的工具输出原地
 *                 换成压缩态,oldest-first,降到 swapTarget。压缩态直接复用,从不重算;不设体积下限,
 *                 因为压缩阈以上、drop 阈以下的那段也值得换。
 *   Leg 2 drop —— 仍超 redline 时把最老的工具输出整段踢出(raw offload,可经 view_turn / read_file 回取)。
 *   (只有 drop 才是真正的 eviction,swap 是更温和的前一步;两者都与 turn 摘要的 summarize 是两回事。)
 *
 * 留给调用方的策略:用哪个预算窗口(主模型 / 压缩模型 → swapTarget、redline);最坏情况两腿用完仍超标
 * 时,本函数永不抛错,只置 `exhausted`,由调用方决定升级(step-runner → ContextLengthError)还是吸收
 * 降级(summarization)。
 *
 * `estimateTokens` 是权威计数,每条腿后重测;腿内逐项的字符增量只是廉价近似,仅用于决定何时停。
 */

import type { UIMessage } from "ai";

import type { ToolCompactor } from "./tool-compactor";
import type { CompactionDeps } from "../types";
import { estimateTokens } from "../utils/messages";
import type { ToolPart } from "./build-part";
import { applyPartReplacements, collectAllToolPartRefs, measurePartSize, refKey } from "./candidates";
import { dropTools } from "./drop";

export interface ReduceToBudgetOptions {
  /**
   * Leg 1 swap 的目标线(≤ redline)。是 Leg 1 内部的停止条件,判定用廉价字符近似(非权威 estimateTokens)。
   * 比 redline 更靠下留出缓冲,让 swap 多腾一点、常常免掉 drop;设成等于 redline 即跳过 Leg 1。
   */
  swapTarget: number;
  /**
   * 红线 —— token 预算的危险临界线,会被越过(不是封顶 ceiling)。一切围着它转,管四处:
   *   1. 触发:`tokens > redline` 才动手,否则 no-op;
   *   2. swap→drop 闸:swap 后已 ≤ redline 则跳过 drop;
   *   3. drop 目标:Leg 2 丢到 ≤ redline 为止(只回红线,不追更低的 swapTarget);
   *   4. exhausted:两腿用完仍 > redline。
   */
  redline: number;
  /** 可选的初始 token 数,传入可省掉首次内部 estimateTokens;不传则内部估算。 */
  seedTokens?: number;
  toolCompactor: ToolCompactor;
  deps: CompactionDeps;
}

export interface ReduceToBudgetResult {
  messages: UIMessage[];
  tokensAfter: number;
  /** 两腿用完仍超 redline —— 由调用方决定升级还是吸收。 */
  exhausted: boolean;
  swappedCount: number;
  droppedCount: number;
}

/**
 * 把 `messages` 削减到 token 预算:先 swap(把有压缩态的工具输出原地换成压缩态、降到 `swapTarget`),
 * 仍超再 drop (把最老的工具输出整段踢出、降到 `redline`),两腿都 oldest-first。
 * 未越 `redline` 直接 no-op 原样返回;两腿用完仍超则置 `exhausted`(本函数永不抛错,升级 / 吸收交给调用方)。两条腿的完整语义见文件头。
 */
export async function reduceToBudget(messages: UIMessage[], opts: ReduceToBudgetOptions): Promise<ReduceToBudgetResult> {
  const { swapTarget, redline, toolCompactor, deps } = opts;
  const count = (m: UIMessage[]): number => estimateTokens(m);

  // 未越红线 → no-op。seedTokens 优先,省掉首次估算。
  let tokens = opts.seedTokens ?? count(messages);
  if (tokens <= redline) {
    return { messages, tokensAfter: tokens, exhausted: false, swappedCount: 0, droppedCount: 0 };
  }

  // Leg 1 swap —— 把有压缩态的工具输出原地换成压缩态,oldest-first,降到 swapTarget。
  let current = messages;
  let swappedCount = 0;
  const replacements = new Map<string, ToolPart>();
  let approx = tokens; // 廉价字符近似,只决定腿内何时停;权威计数在腿后重测。
  for (const ref of collectAllToolPartRefs(current)) {
    if (approx <= swapTarget) break;
    const part = current[ref.msgIdx].parts[ref.partIdx] as ToolPart;
    const stored = await toolCompactor.findCompactedPart(part.toolCallId);
    if (!stored) continue; // 无压缩态可用,跳过
    const compacted = stored.payload as ToolPart;
    approx -= Math.max(0, Math.floor((measurePartSize(part) - measurePartSize(compacted)) / 4)); // 省下 ≈ 体积差 / 4
    replacements.set(refKey(ref), compacted);
    swappedCount++;
  }
  if (replacements.size > 0) current = applyPartReplacements(current, replacements);

  // 权威重测;已回红线下则免 drop。
  tokens = count(current);
  if (tokens <= redline) {
    return { messages: current, tokensAfter: tokens, exhausted: false, swappedCount, droppedCount: 0 };
  }

  // Leg 2 drop —— 仍超红线,把最老的工具输出整段踢出(raw offload,可经 view_turn / read_file 回取),降到 redline。
  const dropped = await dropTools(current, deps, tokens, redline);
  current = dropped.result;
  tokens = count(current);

  // 仍 > redline 即 exhausted。本函数永不抛错,升级 / 吸收由调用方定。
  return {
    messages: current,
    tokensAfter: tokens,
    exhausted: tokens > redline,
    swappedCount,
    droppedCount: dropped.droppedCount,
  };
}
