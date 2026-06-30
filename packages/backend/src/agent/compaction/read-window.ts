/**
 * 读路径的 raw/summary 窗口划分 —— 引擎无关的"近因 + 预算"策略,两个引擎的
 * `buildTurnInput` 与离线 ratio 校准器共用。
 *
 * **什么是 anchor(锚)。** 一个"轮句柄":某条 assistant 消息的 `id`(assistantId)。每条
 * assistant 消息结束一个完成轮,所以用它的 id 就能精确指向"某一轮"。系统里所有轮边界都用这种
 * 句柄表达(`task_compaction.assistantId`、`view_turn(assistantId)` 都是同类句柄)。
 *
 * **read anchor** = 读路径(每轮组装模型输入 `buildTurnInput`)上用来切 summary/raw 的那个
 * anchor —— 与写路径(生成摘要时)记录的 write anchor 相对:读侧决定"这轮怎么拼上下文",写侧决定
 * "摘要覆盖到哪"。本文件只负责读侧。
 *
 *   - `pickReadAnchor` —— 选出 read anchor:决定哪些最近的完成轮保持原文 raw。
 *   - `countKeptRawTurns` —— 上者依赖的 floor+预算纯内核;v2 的 summary 窗口也直接复用。
 *
 * 纯函数(无 IO),只管近因策略,与 summary 写入解耦。
 */

import type { ZapvolMessage } from "@zapvol/common";

import { estimateTokens } from "./utils/messages";

/**
 * 选出 read anchor —— 作为 summary/raw 边界的 `assistantId`,最近的完成轮保持原文。
 * raw 窗口 = anchor 之后的全部;summary 覆盖到 anchor 为止。
 *
 * **注意返回值落在 summary 侧。** 返回的 id 是 summary 应覆盖的**最新一轮**,而非第一条 raw;
 * raw 从它的下一条消息开始。这是读路径(刻意滞后)的边界,与写路径记录的 write anchor 不同。
 *
 * 保留最新若干轮 raw,遵循两条规则:
 *   - **floor** `keepRawTurns` —— 无论大小恒保原文(超大近轮由 in-loop 工具层内部压缩,不在此丢弃);
 *   - **ceiling** `rawBudget`(token)—— floor 之外,累计 token 装得下就继续向旧轮扩,让多个
 *     小轮一起留 raw(→ Σ 变动更少 → 边界缓存更少 miss)。省略 `rawBudget` 即纯按个数(恰好 `keepRawTurns`)。
 *
 * 当全部完成轮都装得下 raw、或完成轮 ≤ `keepRawTurns`(冷启动 / 单轮)时返回 `null`(无 summary,全 raw)。
 */
export function pickReadAnchor(
  messages: readonly ZapvolMessage[],
  opts: { keepRawTurns: number; rawBudget?: number },
): string | null {
  // 各完成轮的边界位置(assistant 消息结束一轮)。
  const positions: number[] = [];
  for (let i = 0; i < messages.length; i++) if (messages[i].role === "assistant") positions.push(i);
  const n = positions.length;
  if (n === 0) return null;

  // 第 i 新完成轮的 token 数(惰性 —— countKeptRawTurns 提前停,预算切点之后的轮不会被序列化)。
  const turnTokensFromNewest = (i: number): number => {
    const k = n - 1 - i; // i=0 → 最新完成轮
    const start = k === 0 ? 0 : positions[k - 1] + 1;
    return estimateTokens(messages.slice(start, positions[k] + 1));
  };

  const kept = countKeptRawTurns(n, turnTokensFromNewest, opts);
  if (kept >= n) return null; // 全部完成轮都装得下 raw → 无 summary
  return messages[positions[n - 1 - kept]].id;
}

/**
 * 稳定 read anchor —— 带 hysteresis(双水位而非单一阈值)的 `pickReadAnchor`,用于 V2
 * segmented 读路径。返回值同类(summary/raw 边界 `assistantId`,或 null = 全 raw)。命名取自
 * 它提供的保证 —— 边界跨轮 byte-stable —— 而非机制本身。
 *
 * **为什么。** 朴素 `pickReadAnchor` 每轮对单一预算重算边界,边界每轮前移约一档 → 前置 Task
 * Context 块每轮变 → 其缓存断点(② turn anchor)每轮 miss。
 *
 * **Hysteresis。** raw 窗口涨过 `rawBudgetHigh` 时,一次性把最老的 raw 轮折进 summary,直到
 * 回落 `rawBudgetLow`,然后 HOLD。两线之间的死区让边界(进而整个 Task Context 块 —— summary
 * 窗口划分与 dropped-index 在冻结的 anchor 上是确定的)跨多轮 byte 不变,缓存连续命中;只有偶尔
 * 的"推进"轮 miss 一次。
 *
 * **无状态。** 完成轮只增不减,边界只向前 ratchet,不会回摆,无需持久化状态。把水位规则在整段轮
 * 序列上 oldest→newest 重放一遍 —— 结果是 messages 的纯函数,下一轮重算得到相同 `assistantId`,
 * 直到出现新的高水位穿越。(重放只测一次每轮 token:O(turns) estimateTokens,与读路径既有的逐轮开销同量级。)
 */
export function pickStableReadAnchor(
  messages: readonly ZapvolMessage[],
  opts: { keepRawTurns: number; rawBudgetHigh: number; rawBudgetLow: number },
): string | null {
  const { keepRawTurns, rawBudgetHigh, rawBudgetLow } = opts;

  const positions: number[] = [];
  for (let i = 0; i < messages.length; i++) if (messages[i].role === "assistant") positions.push(i);
  const n = positions.length;
  if (n === 0) return null;

  // 逐轮 token,oldest→newest(轮 k 跨越 k-1 的 assistant 之后到 k 的 assistant)。
  const turnTokens: number[] = [];
  for (let k = 0; k < n; k++) {
    const start = k === 0 ? 0 : positions[k - 1] + 1;
    turnTokens.push(estimateTokens(messages.slice(start, positions[k] + 1)));
  }

  // 重放水位规则。summarized = 已折进 summary 的最老轮数(即边界):仅当 raw 窗口穿越 HIGH 才
  // 前移,排到 LOW 为止;keepRawTurns floor 始终保最新若干轮 raw(超大近轮 in-loop 压缩,不在此丢弃)。
  let summarized = 0;
  let rawTokens = 0;
  for (let i = 0; i < n; i++) {
    rawTokens += turnTokens[i];
    if (rawTokens > rawBudgetHigh) {
      while (rawTokens > rawBudgetLow && summarized < i + 1 - keepRawTurns) {
        rawTokens -= turnTokens[summarized];
        summarized++;
      }
    }
  }

  if (summarized <= 0) return null; // 无任何轮被 summary → 全 raw
  return messages[positions[summarized - 1]].id; // 最新被 summary 的轮 = anchor
}

/**
 * raw 窗口选择的核心 —— `pickReadAnchor`(线上读路径)与离线 `RAW_WINDOW_BUDGET_RATIO`
 * 校准器共用,确保两者度量同一套策略。
 *
 * 给定 `totalTurns` 个完成轮与惰性 token 访问器(`index` 0 = 最新完成轮),返回最新若干轮保持 raw 的个数:
 *   - **floor** `keepRawTurns` —— 无论大小恒保(超大近轮由 in-loop 工具层内部压缩,绝不在此丢弃);
 *   - **ceiling** `rawBudget`(token)—— floor 之外,累计装得下就继续向旧轮扩;省略 `rawBudget` → 纯按个数(恰好 `keepRawTurns`)。
 *
 * 提前停:绝不索取预算切点之后某轮的 token。调用方把 `kept` 等于 `totalTurns` 视作"无 summary,全 raw"。
 */
export function countKeptRawTurns(
  totalTurns: number,
  turnTokensFromNewest: (index: number) => number,
  opts: { keepRawTurns: number; rawBudget?: number },
): number {
  const { keepRawTurns, rawBudget } = opts;
  // 纯个数模式(无预算)封顶到 floor;预算模式可扩到全部轮。
  const maxKeep = rawBudget === undefined ? keepRawTurns : totalTurns;

  let kept = 0;
  let acc = 0; // 已保留轮的累计 token(仅预算模式)
  for (let i = 0; i < totalTurns && kept < maxKeep; i++) {
    const wouldKeep = kept + 1;
    const tok = rawBudget === undefined ? 0 : turnTokensFromNewest(i);
    // 预算只作用于 floor 之外;floor 轮无条件保留,但仍计数,好让后续轮看到真实窗口大小。
    if (wouldKeep > keepRawTurns && rawBudget !== undefined && acc + tok > rawBudget) break;
    acc += tok;
    kept = wouldKeep;
  }
  return kept;
}
