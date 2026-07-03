/**
 * 预算计算 —— 从 deps + config「预算」段常量算出 { wEff, buffer, trigger, stop } 四元。
 * 双阈值 hysteresis:trigger 开压、stop 停,中间留 buffer 防颠簸。公式与常量定义见 config.ts。
 */

import {
  COMPACTION_STOP_RATIO,
  COMPACTION_TRIGGER_RATIO,
  INSTRUCTIONS_TOKENS_DEFAULT,
  OUTPUT_RESERVED_TOKENS,
  TOOLS_TOKENS_DEFAULT,
} from "./config";
import type { CompactionDeps } from "./types";

export interface BudgetOpts {
  /** 系统提示词开销 (tokens);不传走 INSTRUCTIONS_TOKENS_DEFAULT */
  instructionsTokens?: number;
  /** 工具定义开销 (tokens);不传走 TOOLS_TOKENS_DEFAULT */
  toolsTokens?: number;
}

/**
 * 本轮的预算策略(capacity + hysteresis 双阈值的参数集,computeBudget 的产出)。
 */
export interface BudgetPolicy {
  /** 有效可用空间 (tokens) = W - W_instructions - W_tools - OUTPUT_RESERVED_TOKENS */
  wEff: number;
  /** hysteresis 死区宽度 (tokens) = trigger − stop(派生,便于日志/回读)。 */
  buffer: number;
  /** 触发压缩阈值 (tokens) = wEff × COMPACTION_TRIGGER_RATIO */
  trigger: number;
  /** 压缩停止条件 (tokens) = wEff × COMPACTION_STOP_RATIO (< trigger,hysteresis 防颠簸) */
  stop: number;
}

/**
 * 从 CompactionDeps 算本回合预算(三元核心 + hysteresis)。同一回合内重复调用结果一致
 * (contextWindow 不变、BUFFER 是常量)。
 *
 * instructionsTokens / toolsTokens 解析优先级:opts(per-call,单测用)> deps(agentLoop 起手实测注入)
 * > INSTRUCTIONS_TOKENS_DEFAULT / TOOLS_TOKENS_DEFAULT(单测兜底)。
 */
export function computeBudgetPolicy(deps: CompactionDeps, opts: BudgetOpts = {}): BudgetPolicy {
  const instructionsTokens = opts.instructionsTokens ?? deps.instructionsTokens ?? INSTRUCTIONS_TOKENS_DEFAULT;
  const toolsTokens = opts.toolsTokens ?? deps.toolsTokens ?? TOOLS_TOKENS_DEFAULT;

  const wEff = deps.contextWindow - instructionsTokens - toolsTokens - OUTPUT_RESERVED_TOKENS;
  // trigger / stop 都是 wEff 的比例:死区(trigger−stop)随窗口缩放,永不钳 0(除非 wEff ≤ 0)。
  // clamp 防负窗口(wEff < 0 时两者都为 0)。
  const trigger = Math.max(0, Math.floor(wEff * COMPACTION_TRIGGER_RATIO));
  const stop = Math.max(0, Math.floor(wEff * COMPACTION_STOP_RATIO));
  const buffer = trigger - stop;

  return { wEff, buffer, trigger, stop };
}
