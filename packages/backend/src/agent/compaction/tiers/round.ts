/**
 * Tier Cr —— 整轮折叠（状态机 §8.4.4）
 *
 * Cr 实际消费由 step-compactor.consumeMoreFallbacks 驱动（loop driver 留在主循环），
 * 本文件提供：
 *   - Round 视图工具 —— UIMessage[] → Round[] 折叠 + Cr entry 查找
 *   - K_RECENT_ROUNDS_RAW 保护 —— 候选筛选
 *   - D1 兜底 —— 缓存丢失 / precompute 失败时的 placeholder UIMessage
 *
 * **不**做：LLM 调用（在 round-precompact.ts）；状态变更（在 step-compactor.ts）。
 */

import { isToolUIPart, type UIMessage } from "ai";

import { K_RECENT_ROUNDS_RAW, T_TARGET } from "../config";
import type { CrEntry, Round } from "../types";
import { countTokens, wrapSystemReminder } from "../utils";

// ============================================================================
// Round 视图（UIMessage[] → Round[]）
// ============================================================================

/**
 * 把 UIMessage[] 折叠为 Round[]（每对 user+assistant 折叠为一个 Round）。
 *
 * 假定输入是 alternation 合规（user/assistant 严格交替）—— PR 2 的
 * `mergeConsecutiveSameRole` 在 toModelMessages 收口处保证此前提（消除连续同 role）。
 *
 * **Tail in-progress round** 处理：若最后一条是 user 而无对应 assistant，
 * 输出最后 Round 的 `assistantMsg = null`（表示当前正在 in-progress）。
 *
 * **结构破坏防御**：遇到非预期顺序（如 assistant 在 user 前）则提前返回，
 * 不抛错。极少发生（除非 SDK / prepareInitialMessages 逻辑出 bug）。
 */
export function collectRounds(uiMsgs: readonly UIMessage[]): Round[] {
  const rounds: Round[] = [];
  for (let i = 0; i < uiMsgs.length; i += 2) {
    const userMsg = uiMsgs[i];
    if (!userMsg || userMsg.role !== "user") break; // 结构破坏，停

    const next = uiMsgs[i + 1];
    const assistantMsg = next?.role === "assistant" ? next : null;

    rounds.push({
      index: rounds.length,
      userMsg,
      assistantMsg,
      totalTokens: countTokens(userMsg) + (assistantMsg ? countTokens(assistantMsg) : 0),
    });
  }
  return rounds;
}

/**
 * 查询 round idx 是否落在 Cr 任意 entry 的覆盖范围内（状态机 §8.5.1 不变量 #4 段不重叠）。
 *
 * @returns 命中的 CrEntry，或 undefined
 */
export function findCrEntry(roundIdx: number, cr: ReadonlySet<CrEntry>): CrEntry | undefined {
  for (const e of cr) {
    if (roundIdx >= e.roundRange.first && roundIdx <= e.roundRange.last) return e;
  }
  return undefined;
}

/**
 * 简化版：判定某 round idx 是否已被任意 Cr entry 覆盖。
 * 等价于 `findCrEntry(idx, cr) !== undefined`，但语义更直白。
 */
export function isRoundInCr(roundIdx: number, cr: ReadonlySet<CrEntry>): boolean {
  return findCrEntry(roundIdx, cr) !== undefined;
}

/**
 * 判定某 round 是否受 K_RECENT_ROUNDS_RAW 保护（不进 Cr 候选）。
 *
 * 状态机 §8.4.4.2 保护规则：
 *   - 最新 K_RECENT_ROUNDS_RAW 个**已结束** round 不进 Cr（agent 推理依赖近期上下文）
 *   - 当前 in-progress round 由 `splitRoundsAndTail` / `collectRounds` 自动剔除
 *     （在 tail 中或 assistantMsg=null）—— 不在本函数判定范围
 *
 * `roundIndex` 必须是已结束 round 的 0-based 索引；`totalRounds` 是已结束 round 总数。
 *
 * 在 orchestrator.ts 的 `resolveRoundStatus`（决定哪些 round 进 summary/dropped）
 * 和 `buildResult`（决定哪些 raw round 创建 fallback）双写过同一逻辑，抽到 helper
 * 避免一处改另一处忘的漂移。
 */
export function isRoundProtected(roundIndex: number, totalRounds: number): boolean {
  return roundIndex >= totalRounds - K_RECENT_ROUNDS_RAW;
}

// ============================================================================
// Effective tokens（Cr 候选估算）
// ============================================================================

/**
 * 计算单个 round 在当前 (Ct, Cs) 状态下的 effective tokens（状态机 §8.4.6.3）。
 *
 * 用于 Cr expand loop 的节省量估算 —— 避免用 raw 高估导致提前 break 后 drop 兜底。
 *
 * 计算口径（简化版）：
 *   - userMsg：原样 countTokens（user 消息不被 Ct/Cs 压缩）
 *   - assistantMsg.parts：
 *     - 非 tool part（text / step-start）：countTokens raw
 *     - ToolUIPart：在 Ct → T_TARGET，否则 countTokens raw
 *
 * **简化点**：Cs 段折叠估算暂不精确 —— 需要知道 Cs entry 覆盖了哪些 toolCallId 范围。
 * 当前假设 Cr 候选是"未在 Cs 完全覆盖"的 round。当 Cr 与 Cs 共存时（罕见，一个 round 内
 * 既有 Cs 段摘要又被 Cr 整轮折叠），本函数会少计 Cs 段折叠的节省，输出偏大；
 * 这是**安全方向**偏差（不会高估节省）。
 *
 * @param round  目标 round
 * @param ct     当前 `ToolCompactionState.applied`
 * @param _cs    保留参数：Cr+Cs 共存场景下的精确折叠估算入口（当前未使用）
 * @returns 该 round 在 LLM view 中的实际 token 数（粗估，偏保守）
 */
export function countEffectiveRoundTokens(
  round: Round,
  ct: ReadonlySet<string>,
  _cs?: ReadonlySet<CrEntry>,
): number {
  let total = countTokens(round.userMsg);
  if (round.assistantMsg) {
    for (const part of round.assistantMsg.parts) {
      if (isToolUIPart(part)) {
        const toolCallId = (part as { toolCallId: string }).toolCallId;
        total += ct.has(toolCallId) ? T_TARGET : countTokens(part);
      } else {
        total += countTokens(part as UIMessage["parts"][number]);
      }
    }
  }
  return total;
}

// ============================================================================
// D1 兜底：Round drop placeholder
// ============================================================================

/**
 * 为缓存丢失 / precompute 失败的 round 生成 drop placeholder UIMessage。
 *
 * 形态：完整的 user-role UIMessage（与正常 RoundSummary 同 shape），
 * 调用方拿到的永远是合法 CrEntry.summaryMessage，无需 try/catch。
 *
 * @param roundIndex   被 drop 的 round 逻辑索引（R_{roundIndex+1}）
 * @param offloadPath  原始 round 内容落盘路径；不传时只标注"已 drop 但 offload 不可用"
 */
export function makeRoundDropPlaceholder(roundIndex: number, offloadPath?: string): UIMessage {
  const recoveryHint = offloadPath
    ? `Use read_file("${offloadPath}") to recover specifics if needed.`
    : `Original content unavailable (no offload path).`;

  return {
    id: `cr_drop_${roundIndex}`,
    role: "user",
    parts: [
      {
        type: "text",
        text: wrapSystemReminder(
          `[ROUND DROPPED] R_${roundIndex + 1} compaction failed or cache missing — narrative detail lost. ${recoveryHint}`,
        ),
      },
    ],
  } as UIMessage;
}
