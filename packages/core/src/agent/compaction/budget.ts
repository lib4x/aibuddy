/**
 * 【策略 policy】预算计算 —— 从 deps + config「预算」段常量算出 { wEff, buffer, trigger, stop } 四元。
 * 双阈值 hysteresis:trigger 开压、stop 停,中间留 buffer 防颠簸。公式与常量定义见 config.ts。
 */

import type { Instructions, ToolSet } from "ai";

import { getLogger } from "../../logger";
import { estimateTokens, estimateToolsTokens } from "../../utils/token-utils";
import { COMPACTION_STOP_RATIO, COMPACTION_TRIGGER_RATIO, OUTPUT_RESERVED_TOKENS } from "./config";
import type { CompactionDeps } from "./types";

/**
 * 每轮固定开销的**实测 token 分项**(由 `OverheadInputs` 经 `computeBudgetPolicy` 测得):系统提示词 + 工具定义。
 * 与对话内容无关、每轮都在;存进 `BudgetPolicy.overhead` 供 admin 展示,其和为提示词总开销。
 */
export interface OverheadTokens {
  /** 系统提示词开销 (tokens) */
  instructionsTokens: number;
  /** 工具定义开销 (tokens) */
  toolsTokens: number;
}

/** 算 overhead 的**原料** —— 本轮真正喂给 agent 的 system instructions + 工具集;引擎构造期传入,实测成 `OverheadTokens`。 */
export interface OverheadInputs {
  instructions: Instructions;
  tools: ToolSet;
}

/**
 * 本轮的预算策略(capacity + hysteresis 双阈值的参数集,computeBudget 的产出)。
 */
export interface BudgetPolicy {
  /** 有效可用空间 (tokens) = W − OUTPUT_RESERVED − (ignoreOverhead ? 0 : W_instructions + W_tools) */
  wEff: number;
  /** 提示词固定开销的分项(instructions + tools),**始终存实测值**供 admin 展示;是否从 wEff 扣掉由
   *  `computeBudgetPolicy` 的 `ignoreOverhead` 决定(压缩门槛走窗口口径时不扣,这里仍留真实数)。 */
  overhead: OverheadTokens;
  /** hysteresis 死区宽度 (tokens) = trigger − stop(派生,便于日志/回读)。 */
  buffer: number;
  /** 触发压缩阈值 (tokens) = wEff × COMPACTION_TRIGGER_RATIO */
  trigger: number;
  /** 压缩停止条件 (tokens) = wEff × COMPACTION_STOP_RATIO (< trigger,hysteresis 防颠簸) */
  stop: number;
}

/**
 * 从 CompactionDeps + 本轮 prompt 算预算(三元核心 + hysteresis)。引擎在 `buildTurnInput` 起手调一次,
 * 产出的 policy 整轮复用(prepareStep 预测 + admin 快照 + gating),不在每 step 重算。异步 —— 内部实测 overhead
 * (`estimateToolsTokens` 需 await 每个 tool 的 jsonSchema);logger 走 ambient。
 *
 * `overhead` 字段**始终**存实测的 instructions / tools token 数,供 admin 展示。
 *
 * `ignoreOverhead`(默认 false):压缩门槛只按**窗口口径**算 wEff —— overhead 不从 window 扣(它已折在实测锚
 * predictedTokens 里,再扣就是双扣)。两个引擎的 gating 都传 `true`;`false` 是旧的消息空间口径(从 window 扣 overhead)。
 */
export async function computeBudgetPolicy(
  deps: CompactionDeps,
  { instructions, tools }: OverheadInputs,
  ignoreOverhead = false,
): Promise<BudgetPolicy> {
  const instructionsTokens = estimateTokens(instructions);
  const toolsTokens = await estimateToolsTokens(tools, getLogger("compaction-budget"));

  const wEff = deps.contextWindow - (ignoreOverhead ? 0 : instructionsTokens + toolsTokens) - OUTPUT_RESERVED_TOKENS;
  // trigger / stop 都是 wEff 的比例:死区(trigger−stop)随窗口缩放,永不钳 0(除非 wEff ≤ 0)。
  // clamp 防负窗口(wEff < 0 时两者都为 0)。
  const trigger = Math.max(0, Math.floor(wEff * COMPACTION_TRIGGER_RATIO));
  const stop = Math.max(0, Math.floor(wEff * COMPACTION_STOP_RATIO));

  return { wEff, overhead: { instructionsTokens, toolsTokens }, buffer: trigger - stop, trigger, stop };
}
