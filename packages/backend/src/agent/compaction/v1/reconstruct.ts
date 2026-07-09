/**
 * Turn 重建 —— 从仓库读取返回的消息组装出 `{ user, assistant }` 的 `Turn`。纯函数(无 IO),
 * 被两个 job 驱动共用(rolling 的 `runCompactionJob` + segmented 的 `runSegmentedCompactionJob`),
 * 因此放在引擎无关的 `turn/` 目录,而非任一驱动旁边。它产出的正是 `summarizeTurn` 所消费的
 * `Turn` —— reconstruct → summarize。
 */

import type { AppMessage, AppUIMessage } from "@zapvol/common";

import type { Turn } from "../types";

/**
 * 从 `findTurnMessages` 返回的 `[prev?, target_assistant]` 数组中挑出 `{user, assistant}`。
 * 当目标轮没有前置 user 时(首轮没有 user 就开始,或 prev 是 chained-assistant / tool-only)返回
 * `null`。worker 把 null 视作永久失败。
 *
 * 约定:`findTurnMessages` 把 `messages` 组织成 `[assistant]`(长度 1)或 `[prev, assistant]`
 * (长度 2)。assistant 永远是最后一个元素。按位置(而非按 role 做 `.find()`)取 assistant,能稳健
 * 应对 prev 本身也是 `assistant` 的情形(chained turn)—— 此时下方的 user 校验会干净地返回 null。
 */
export function pickTurnUserAndAssistant(messages: readonly AppMessage[]): Turn | null {
  if (messages.length === 0) return null;
  const assistant = messages[messages.length - 1];
  if (assistant.role !== "assistant") return null;
  // 仅当 prev 存在且是 user 时才配对。tool / nudge / assistant 类型的 prev
  // 无法锚定一个抽取轮 —— 视作格式异常并跳过。
  const prev = messages.length >= 2 ? messages[messages.length - 2] : null;
  if (!prev || prev.role !== "user") return null;
  return {
    user: prev as Extract<AppUIMessage, { role: "user" }>,
    assistant: assistant as Extract<AppUIMessage, { role: "assistant" }>,
  };
}
