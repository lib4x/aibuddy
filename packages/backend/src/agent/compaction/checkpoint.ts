/**
 * Checkpoint 派生 —— stepRunner 启动时的 in-flight state 选择。
 *
 * 现在只有 inFlightTurn 一档:HITL pause / abort+resume / crash 后,
 * 上一次 stream() 末序列化的 precompact map 喂回 stepRunner。
 */

import type { CompactionCheckpoint } from "../types";
import type { InFlightTurnState } from "./runner";

/**
 * 从 checkpoint 选 stepRunner 初始化 state。冷启动 / 新 turn → undefined,
 * 同 turn 续命 → checkpoint.inFlightTurn。
 */
export function pickInFlightTurnState(checkpoint: CompactionCheckpoint): InFlightTurnState | undefined {
  return checkpoint.inFlightTurn;
}
