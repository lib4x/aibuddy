/**
 * 预算计算 —— BUFFER 显式语义
 *
 * 三元核心:
 *   W (上下文窗口)       由 CompactionDeps.contextWindow 注入(模型相关)
 *   W_eff = W - W_system - W_tools - OUTPUT_RESERVED_TOKENS  (有效可用空间)
 *   BUFFER = STEP_BUFFER_COUNT × POST_PRECOMPACT_TOOL_CAP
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

import type { CompactionDeps } from "../types";
import {
  OUTPUT_RESERVED_TOKENS,
  POST_PRECOMPACT_TOOL_CAP,
  readCompactionTestOverride,
  STEP_BUFFER_COUNT,
} from "./config";

/** Loud-once guard so a left-on test override surfaces in logs without per-round spam. */
let warnedTestBudgetOverride = false;

/** 系统提示词 token 估算默认值(实测值通过 opts.systemTokens 覆盖) */
export const SYSTEM_TOKENS_DEFAULT = 10_000;

/** 工具定义 token 估算默认值(实测值通过 opts.toolsTokens 覆盖) */
export const TOOLS_TOKENS_DEFAULT = 5_000;

export interface BudgetOpts {
  /** 系统提示词开销 (tokens);不传走 SYSTEM_TOKENS_DEFAULT */
  systemTokens?: number;
  /** 工具定义开销 (tokens);不传走 TOOLS_TOKENS_DEFAULT */
  toolsTokens?: number;
}

/**
 * 本轮的预算策略(capacity + hysteresis 双阈值的参数集,computeBudget 的产出)。
 */
export interface BudgetPolicy {
  /** 有效可用空间 (tokens) = W - W_system - W_tools - OUTPUT_RESERVED_TOKENS */
  wEff: number;
  /** BUFFER (tokens) = STEP_BUFFER_COUNT × POST_PRECOMPACT_TOOL_CAP */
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
 *   - 每 R 起手调用一次
 *   - 同 R 内 step 重复调用结果一致(contextWindow 不变;BUFFER 是常量)
 *   - 调用方持有 trigger + stop,向下传递时各 expand 函数据此判定 trigger / stop
 *
 * systemTokens / toolsTokens 解析优先级:
 *   1. opts.systemTokens / opts.toolsTokens(per-call override,单测用)
 *   2. deps.systemTokens / deps.toolsTokens(agentLoop 起手实测后注入)
 *   3. SYSTEM_TOKENS_DEFAULT / TOOLS_TOKENS_DEFAULT(纯单测兜底)
 */
export function computeBudget(deps: CompactionDeps, opts: BudgetOpts = {}): BudgetPolicy {
  const systemTokens = opts.systemTokens ?? deps.systemTokens ?? SYSTEM_TOKENS_DEFAULT;
  const toolsTokens = opts.toolsTokens ?? deps.toolsTokens ?? TOOLS_TOKENS_DEFAULT;

  // TEST-ONLY overrides (see config.ts header). Unset in prod / unit tests →
  // identical to the original formula. windowOverride lowers the budget-only W
  // (NOT the real model window); bufferOverride keeps trigger positive on a
  // small test window.
  const windowOverride = readCompactionTestOverride("COMPACTION_TEST_WINDOW");
  const bufferOverride = readCompactionTestOverride("COMPACTION_TEST_BUFFER");

  const w = windowOverride ?? deps.contextWindow;
  // wEff may go negative for a tiny window — intentional (only trigger/stop clamp);
  // it's an informational field, never a divisor. Matches the original formula.
  const wEff = w - systemTokens - toolsTokens - OUTPUT_RESERVED_TOKENS;
  const buffer = bufferOverride ?? STEP_BUFFER_COUNT * POST_PRECOMPACT_TOOL_CAP;
  const trigger = Math.max(0, wEff - buffer);
  const stop = Math.max(0, trigger - buffer);

  if ((windowOverride != null || bufferOverride != null) && !warnedTestBudgetOverride) {
    warnedTestBudgetOverride = true;
    deps.logger.warn("compaction.test_budget_override_active", {
      windowOverride,
      bufferOverride,
      wEff,
      trigger,
      stop,
    });
  }

  return { wEff, buffer, trigger, stop };
}
