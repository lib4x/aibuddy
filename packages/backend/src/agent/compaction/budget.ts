/**
 * 预算计算 —— 从 deps + config「预算」段常量算出 { wEff, buffer, trigger, stop } 四元。
 * 双阈值 hysteresis:trigger 开压、stop 停,中间留 buffer 防颠簸。公式与常量定义见 config.ts。
 */

import type { Instructions, ToolSet } from "ai";

import { getLogger } from "../../logger";
import { estimateTokens, estimateToolsTokens } from "../../utils/token-utils";
import {
  COMPACTION_STOP_RATIO,
  COMPACTION_TRIGGER_RATIO,
  INSTRUCTIONS_TOKENS_DEFAULT,
  OUTPUT_RESERVED_TOKENS,
  TOOLS_TOKENS_DEFAULT,
} from "./config";
import type { CompactionDeps } from "./types";

/**
 * 每轮固定的提示词开销 —— 逐项拆解:系统提示词 + 工具定义的实测 token 数。
 * 与对话内容无关、每轮都在,从 window 里先扣掉(分项即 `BudgetPolicy.overhead`,其和为提示词总开销)。
 */
export interface Overhead {
  /** 系统提示词开销 (tokens) */
  instructionsTokens: number;
  /** 工具定义开销 (tokens) */
  toolsTokens: number;
}

/** `computeBudgetPolicy` 的可选实测开销;缺项走 INSTRUCTIONS_TOKENS_DEFAULT / TOOLS_TOKENS_DEFAULT 兜底。 */
export type BudgetOpts = Partial<Overhead>;

/**
 * 本轮的预算策略(capacity + hysteresis 双阈值的参数集,computeBudget 的产出)。
 */
export interface BudgetPolicy {
  /** 有效可用空间 (tokens) = W - W_instructions - W_tools - OUTPUT_RESERVED_TOKENS */
  wEff: number;
  /** 提示词固定开销的分项(已兜底):instructions + tools。v3 求和后从真实 inputTokens 里减掉，
   *  还原出 trigger/estimate 工作的「消息 token」数(与 wEff 用的是同一组解析值)。 */
  overhead: Overhead;
  /** hysteresis 死区宽度 (tokens) = trigger − stop(派生,便于日志/回读)。 */
  buffer: number;
  /** 触发压缩阈值 (tokens) = wEff × COMPACTION_TRIGGER_RATIO */
  trigger: number;
  /** 压缩停止条件 (tokens) = wEff × COMPACTION_STOP_RATIO (< trigger,hysteresis 防颠簸) */
  stop: number;
}

/**
 * 从 CompactionDeps 算本回合预算(三元核心 + hysteresis)。BudgetPolicy 是每 turn 不变量
 * (contextWindow 不变、BUFFER 是常量)—— 故引擎在 `buildTurnInput` 起手经 `measureBudgetPolicy` 只调本函数
 * 一次,产出的 policy 在整轮内复用(prepareStep 预测 + admin 快照 + gating),不再在每 step 重算。
 *
 * instructionsTokens / toolsTokens 来自 opts —— per-turn 实测开销(引擎起手经 measureBudgetPolicy 实测;纯单测直接传)。
 * 不传 → INSTRUCTIONS_TOKENS_DEFAULT / TOOLS_TOKENS_DEFAULT 兜底。它们是"本轮的度量值",不是 deps ——
 * 故走 opts 而非 CompactionDeps。
 */
export function computeBudgetPolicy(
  deps: CompactionDeps,
  { instructionsTokens = INSTRUCTIONS_TOKENS_DEFAULT, toolsTokens = TOOLS_TOKENS_DEFAULT }: BudgetOpts = {},
): BudgetPolicy {
  const overheadTokens = instructionsTokens + toolsTokens;

  const wEff = deps.contextWindow - overheadTokens - OUTPUT_RESERVED_TOKENS;
  // trigger / stop 都是 wEff 的比例:死区(trigger−stop)随窗口缩放,永不钳 0(除非 wEff ≤ 0)。
  // clamp 防负窗口(wEff < 0 时两者都为 0)。
  const trigger = Math.max(0, Math.floor(wEff * COMPACTION_TRIGGER_RATIO));
  const stop = Math.max(0, Math.floor(wEff * COMPACTION_STOP_RATIO));
  const buffer = trigger - stop;

  return { wEff, overhead: { instructionsTokens, toolsTokens }, buffer, trigger, stop };
}

/**
 * 实测本轮 overhead(**本轮真正喂给 agent 的** instructions + tools 的 token 数)→ 算消息空间 BudgetPolicy。
 *
 * 引擎在 `buildTurnInput` 起手时调用:度量与其唯一消费者(budget)同处,杜绝跨层传旧值的漂移。异步 ——
 * `estimateToolsTokens` 需 await 每个 tool 的 jsonSchema。logger 走 ambient(`getLogger`),不穿线。
 */
export async function measureBudgetPolicy(
  deps: CompactionDeps,
  prompt: { instructions: Instructions; tools: ToolSet },
): Promise<BudgetPolicy> {
  const instructionsTokens = estimateTokens(prompt.instructions);
  const toolsTokens = await estimateToolsTokens(prompt.tools, getLogger("compaction-budget"));
  return computeBudgetPolicy(deps, { instructionsTokens, toolsTokens });
}
