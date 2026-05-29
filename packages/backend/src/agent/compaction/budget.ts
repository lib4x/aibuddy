/**
 * 预算计算 —— BUFFER 显式语义
 *
 * 三元核心:
 *   W (上下文窗口)       由 CompactionDeps.contextWindow 注入(模型相关)
 *   W_eff = W - W_system - W_tools - W_OUTPUT  (有效可用空间)
 *   BUFFER = MIN_STEPS_BETWEEN_TRIGGERS × MAX_POST_PRECOMPACT_TOOL_TOKENS
 *   trigger = W_eff - BUFFER     (超过即触发压缩)
 *   stop    = trigger - BUFFER   (压缩停止条件,< trigger,留 buffer 防颠簸)
 *
 * **设计语义**:每次触发后,N 步内不再触发(每步增量 ≤ 1 个 max-tool 输出)。
 *
 * 不对称 hysteresis:
 *   触发用 trigger —— current_step_input > trigger 进入压缩
 *   停止用 stop    —— 每次压"过头"留 buffer,下一步加 1 个 tool 不会立即再触发
 *   D-tier 用 trigger —— drop placeholder 之后回到 trigger 即放行(不强求 stop)
 *
 * W_system / W_tools 默认值用静态值;
 */

import { MAX_POST_PRECOMPACT_TOOL_TOKENS, MIN_STEPS_BETWEEN_TRIGGERS, W_OUTPUT } from "./config";
import type { CompactionDeps } from "./types";

/** 系统提示词 token 估算默认值(实测值通过 opts.wSystem 覆盖) */
export const W_SYSTEM_DEFAULT = 10_000;

/** 工具定义 token 估算默认值(实测值通过 opts.wTools 覆盖) */
export const W_TOOLS_DEFAULT = 5_000;

export interface BudgetOpts {
  /** 系统提示词开销 (tokens);不传走 W_SYSTEM_DEFAULT */
  wSystem?: number;
  /** 工具定义开销 (tokens);不传走 W_TOOLS_DEFAULT */
  wTools?: number;
}

/**
 * 本轮的预算策略(capacity + hysteresis 双阈值的参数集,computeBudget 的产出)。
 */
export interface BudgetPolicy {
  /** 有效可用空间 (tokens) = W - W_system - W_tools - W_OUTPUT */
  wEff: number;
  /** BUFFER (tokens) = MIN_STEPS_BETWEEN_TRIGGERS × MAX_POST_PRECOMPACT_TOOL_TOKENS */
  buffer: number;
  /** 触发压缩阈值 (tokens) = wEff - buffer */
  trigger: number;
  /** 压缩停止条件 (tokens) = trigger - buffer (hysteresis 防颠簸) */
  stop: number;
}

/**
 * 从 CompactionDeps 计算本回合预算上下文(三元核心 + hysteresis)。
 *
 * 设计说明:
 *   - 每 R 起手调用一次(W_system / W_tools 实测后传入 opts;当前用默认值)
 *   - 同 R 内 step 重复调用结果一致(contextWindow 不变;BUFFER 是常量)
 *   - 调用方持有 trigger + stop,向下传递时各 expand 函数据此判定 trigger / stop
 */
export function computeBudget(deps: CompactionDeps, opts: BudgetOpts = {}): BudgetPolicy {
  const wSystem = opts.wSystem ?? W_SYSTEM_DEFAULT;
  const wTools = opts.wTools ?? W_TOOLS_DEFAULT;
  const wEff = deps.contextWindow - wSystem - wTools - W_OUTPUT;
  const buffer = MIN_STEPS_BETWEEN_TRIGGERS * MAX_POST_PRECOMPACT_TOOL_TOKENS;
  const trigger = Math.max(0, wEff - buffer);
  const stop = Math.max(0, trigger - buffer);
  return { wEff, buffer, trigger, stop };
}
