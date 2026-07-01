/**
 * 预算计算 —— 从 deps + config「预算」段常量算出 { wEff, buffer, trigger, stop } 四元。
 * 双阈值 hysteresis:trigger 开压、stop 停,中间留 buffer 防颠簸。公式与常量定义见 config.ts。
 */

import {
  OUTPUT_RESERVED_TOKENS,
  POST_PRECOMPACT_TOOL_CAP,
  STEP_BUFFER_COUNT,
  INSTRUCTIONS_TOKENS_DEFAULT,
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
  /** BUFFER (tokens) = STEP_BUFFER_COUNT × POST_PRECOMPACT_TOOL_CAP */
  buffer: number;
  /** 触发压缩阈值 (tokens) = wEff - buffer */
  trigger: number;
  /** 压缩停止条件 (tokens) = trigger - buffer (hysteresis 防颠簸) */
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

  // 窗口已在 createCompactionDeps 经 getCompactionContextWindow 应用了 COMPACTION_CONTEXT_WINDOW
  // 测试覆盖,这里直接用 —— 不再读第二个 env(纯函数)。
  const wEff = deps.contextWindow - instructionsTokens - toolsTokens - OUTPUT_RESERVED_TOKENS;
  // 压缩后还要能容纳 N 个 step 的 tool 输出
  const buffer = STEP_BUFFER_COUNT * POST_PRECOMPACT_TOOL_CAP;
  // 触发线:用满 wEff 再留一个 buffer;超过它即开压。clamp 防小窗口下算成负数。
  const trigger = Math.max(0, wEff - buffer);
  // 停止线:trigger 再下移一个 buffer(hysteresis 死区)——压到这停,下一步加 1 个 tool 不会立即再触发。
  const stop = Math.max(0, trigger - buffer);

  return { wEff, buffer, trigger, stop };
}
