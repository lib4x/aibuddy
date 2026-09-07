/** 计算双阈值压缩预算：达到 trigger 开始压缩，降至 stop 后停止。 */

import type { Instructions, ToolSet } from "ai";

import { getLogger } from "@aibuddy/logger";

import { COMPACTION_STOP_RATIO, COMPACTION_TRIGGER_RATIO, OUTPUT_RESERVED_TOKENS } from "./config";
import { estimateTokens, estimateToolsTokens } from "./token-utils";
import type { CompactionDeps } from "./contracts";

/** 每轮固定的 instructions 和 tools token 开销。 */
export interface OverheadTokens {
  /** 系统提示词开销 (tokens) */
  instructionsTokens: number;
  /** 工具定义开销 (tokens) */
  toolsTokens: number;
}

/** 计算 overhead 所需的实际 instructions 与 tools。 */
export interface OverheadInputs {
  instructions: Instructions;
  tools: ToolSet;
}

/** 整个 turn 复用的窗口容量与 hysteresis 阈值。 */
export interface BudgetPolicy {
  /** 有效可用空间 (tokens) = W − OUTPUT_RESERVED − (ignoreOverhead ? 0 : W_instructions + W_tools) */
  wEff: number;
  /** 实测固定开销；是否从 wEff 扣除由 `ignoreOverhead` 决定。 */
  overhead: OverheadTokens;
  /** Hysteresis 宽度：trigger − stop。 */
  buffer: number;
  /** 触发压缩阈值 (tokens) = wEff × COMPACTION_TRIGGER_RATIO */
  trigger: number;
  /** 压缩停止条件 (tokens) = wEff × COMPACTION_STOP_RATIO (< trigger,hysteresis 防颠簸) */
  stop: number;
}

/**
 * 根据模型窗口和实际 prompt 计算整轮预算。真实 usage 锚已包含 overhead 时传 `ignoreOverhead=true`，
 * 避免重复扣除 instructions 和 tools。
 */
export async function computeBudgetPolicy(
  deps: CompactionDeps,
  { instructions, tools }: OverheadInputs,
  ignoreOverhead = false,
): Promise<BudgetPolicy> {
  const instructionsTokens = estimateTokens(instructions);
  const toolsTokens = await estimateToolsTokens(tools, getLogger("compaction-budget"));

  const wEff = deps.contextWindow - (ignoreOverhead ? 0 : instructionsTokens + toolsTokens) - OUTPUT_RESERVED_TOKENS;
  // 阈值随窗口缩放；无可用窗口时钳为 0。
  const trigger = Math.max(0, Math.floor(wEff * COMPACTION_TRIGGER_RATIO));
  const stop = Math.max(0, Math.floor(wEff * COMPACTION_STOP_RATIO));

  return { wEff, overhead: { instructionsTokens, toolsTokens }, buffer: trigger - stop, trigger, stop };
}
