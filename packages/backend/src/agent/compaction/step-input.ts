/**
 * 当前 step 的 LLM input token 数计算（状态机 §5）
 *
 * 调用位置：AI SDK loop 的 `prepareStep` 回调内部 —— "current step" 即将发起 LLM call，
 * 我们要预估它的 input prompt 大小。
 *
 * 状态机 §5 公式：
 *
 *   current_step_input ≈ lastStepTotalTokens + tokens(pending_tool_results)
 *
 *   - lastStepTotalTokens         = 上一 step 的 `usage.totalTokens`（= 上一 step 的 input + output）。
 *                             由 onStepFinish 写入；轮起点 seed 自 checkpoint。
 *                             从当前 step 视角即"prev step tokens"。命名与 ZapvolContext.lastStepTotalTokens /
 *                             CompactionDeps.getLastStepTotalTokens() 对齐。
 *   - pending_tool_results = 已 append 进 history 但还没被任何 LLM 调用见过的尾部消息
 *                             （tool result / 新 user / HITL 追加）。
 *
 * 实测策略（不全量重 tokenize）：
 *   倒序扫 rawMsgs，**统计末尾所有未送 LLM 的消息**（user 或 tool），
 *   遇到 `assistant` 即停（上一 step 的 LLM 输出终点 = pending 区起点）。
 *
 * 单一规则覆盖三种典型 pending 形态（state-machine §5 表）：
 *
 *   | 末尾 形态                         | 含义                             | pending 构成                        |
 *   |---|---|---|
 *   | tool（轮内常规）                    | LLM 刚返回 tool_use 且执行完     | tokens(tool_result × N)             |
 *   | user，前一条是 assistant            | R_{n+1}.S_1 起手（R_n 已 text） | tokens(user)                        |
 *   | user，前面有 tool 串                | R_n 中断后 R_{n+1} 接管         | tokens(user) + tokens(tool × N)     |
 *
 * 一律靠"倒序走，遇 assistant 即停"覆盖，无需特例分支。
 */

import type { ModelMessage } from "ai";

import { countTokens } from "./utils";

/**
 * 倒序扫 rawMsgs 末尾，统计所有 pending（未送上一 step LLM）的消息 token 数。
 *
 * 终止条件：遇到 `assistant` role 即停（assistant 是上一 step 的 LLM 输出，已计入 lastStepTotalTokens）。
 * 不计入：assistant 自身（已在 lastStepTotalTokens 里）。
 *
 * @param rawMsgs  AI SDK 传入 prepareStep 的完整消息列表（pre-replay）
 * @returns 末尾 pending 消息的 token 总和；空 / 无 pending 时返回 0
 */
export function countPendingInputTokens(rawMsgs: readonly ModelMessage[]): number {
  let total = 0;
  for (let i = rawMsgs.length - 1; i >= 0; i--) {
    if (rawMsgs[i].role === "assistant") break; // 上一 step LLM 输出终点
    total += countTokens(rawMsgs[i]);
  }
  return total;
}

/**
 * 计算当前 step 的 LLM input token 数（状态机 §5）—— 纯公式 leaf。
 *
 *   current_step_input ≈ lastStepTotalTokens + countPendingInputTokens(rawMsgs)
 *
 * S_1 边界（首步无上下文）：lastStepTotalTokens=null → 全量 `countTokens(rawMsgs)`。
 *
 * **保守偏差**：若 Cr/Cs/Ct 在前几步压缩了某些 round，rawMsgs 的 pending 部分计入但
 * 历史 prefix 已被压缩成更短的形态。实际 input < 此返回值。这是**安全方向**偏差
 * —— 容易触发更早的压缩（不会漏过应触发的场景），与状态机 §5 设计意图一致。
 *
 * State-aware 包装见 `step-compactor.countCurrentStepInputTokens`（带 getLastStepTotalTokens 读取 + fallback）。
 *
 * @param rawMsgs        prepareStep 传入的完整消息列表（pre-replay）
 * @param lastStepTotalTokens  上一 step 的 `usage.totalTokens`（= 当前 prompt 已知前缀大小）；
 *                       首步传 null。命名与 `ZapvolContext.lastStepTotalTokens` /
 *                       `CompactionDeps.getLastStepTotalTokens()` 对齐
 */
export function countCurrentStepInput(rawMsgs: readonly ModelMessage[], lastStepTotalTokens: number | null): number {
  if (lastStepTotalTokens === null) {
    // S_1：首步无上次实测，全量算（rawMsgs 通常仅含初始 user，体积小）
    return countTokens(rawMsgs as ModelMessage[]);
  }
  return lastStepTotalTokens + countPendingInputTokens(rawMsgs);
}
