/**
 * 预算计算（状态机 §1.3 容量与预算）
 *
 * 三元核心：
 *   W (上下文窗口)         由 CompactionDeps.contextWindow 注入（模型相关）
 *   W_eff = W - W_system - W_tools - W_OUTPUT  (有效可用)
 *   budget = W_eff × BUDGET_RATIO              (触发压缩阈值)
 *   target = budget × HYSTERESIS_TARGET_RATIO  (压缩停止条件，< budget，避免颠簸)
 *
 * Hysteresis 不对称：
 *   触发用 budget   ——current_step_input > budget 进入压缩
 *   停止用 target   ——每次压"过头"留 buffer，下一步 +5K tool_result 不会立即再触发
 *   D-tier 用 budget——drop placeholder 之后回到 budget 即放行（不强求 target）
 *
 * 渐进迁移（cache-strategy §4）：
 *   当前 BUDGET_RATIO = 0.2（结构重构起步）；设计目标 0.85，分阶段上调。
 *
 * W_system / W_tools 默认值：
 *   - 设计文档要求每 R 起手用 js-tiktoken 实测；当前用静态默认
 *   - TODO: 在 agent-round.ts 起手实测后通过 `opts` 传入精确值
 */

import { BUDGET_RATIO, HYSTERESIS_TARGET_RATIO, W_OUTPUT } from "./config";
import type { CompactionDeps } from "./types";

/** 系统提示词 token 估算默认值（实测值通过 opts.wSystem 覆盖） */
export const W_SYSTEM_DEFAULT = 10_000;

/** 工具定义 token 估算默认值（实测值通过 opts.wTools 覆盖） */
export const W_TOOLS_DEFAULT = 5_000;

export interface BudgetOpts {
  /** 系统提示词开销 (tokens)；不传走 W_SYSTEM_DEFAULT */
  wSystem?: number;
  /** 工具定义开销 (tokens)；不传走 W_TOOLS_DEFAULT */
  wTools?: number;
}

/**
 * 本轮的预算策略（capacity + hysteresis 双阈值的参数集，computeBudget 的产出）。
 *
 * 三个字段对应预算系统的三类语义：
 *   - 容量 (`wEff`)    —— 总盘子有多大（一次性算出，本轮不变）
 *   - 触发 (`budget`)  —— 何时**开始**压缩
 *   - 停止 (`target`)  —— 压缩**停在哪**（< budget，hysteresis buffer）
 */
export interface BudgetPolicy {
  /** 有效可用空间 (tokens) = W - W_system - W_tools - W_OUTPUT */
  wEff: number;
  /** 触发压缩阈值 (tokens) = wEff × BUDGET_RATIO */
  budget: number;
  /** 压缩停止条件 (tokens) = budget × HYSTERESIS_TARGET_RATIO，< budget */
  target: number;
}

/**
 * 从 CompactionDeps 计算本回合预算上下文（状态机 §1.3 三元核心 + hysteresis target）。
 *
 * 设计说明：
 *   - 每 R 起手调用一次（W_system / W_tools 实测后传入 opts；当前用默认值）
 *   - 同 R 内 step 重复调用结果一致（contextWindow 不变；W_OUTPUT 是常量）
 *   - 调用方持有 budget + target，向下传递时各 expand 函数据此判定 trigger / stop
 */
export function computeBudget(deps: CompactionDeps, opts: BudgetOpts = {}): BudgetPolicy {
  const wSystem = opts.wSystem ?? W_SYSTEM_DEFAULT;
  const wTools = opts.wTools ?? W_TOOLS_DEFAULT;
  const wEff = deps.contextWindow - wSystem - wTools - W_OUTPUT;
  const budget = Math.floor(wEff * BUDGET_RATIO);
  const target = Math.floor(budget * HYSTERESIS_TARGET_RATIO);
  return { wEff, budget, target };
}

/**
 * 从 budget 派生 target（hysteresis stop threshold）。
 *
 * 内部函数（resolveRoundStatus / compactTools 等）只拿到 budget 时用此 helper 派生 target，
 * 避免每个函数都得知道 HYSTERESIS_TARGET_RATIO 常量。
 */
export function targetFromBudget(budget: number): number {
  return Math.floor(budget * HYSTERESIS_TARGET_RATIO);
}
