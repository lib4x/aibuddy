/** Turn-scoped token prediction and anti-thrash state: measured anchor + estimated next increment. */

import type { LanguageModelUsage } from "ai";

export const MAX_INEFFECTIVE_COMPACTIONS = 2;
export const INEFFECTIVE_SAVINGS_RATIO = 0.1;

export interface CompactionState {
  /**
   * 喂本步真实 `usage` + 下一步 `inc`(增量 = 工具结果的 char 估)。锚 = `inputTokens + outputTokens`(含实测
   * output,不减 overhead)。onStepEnd 调:usage 立锚、inc 供下一步门控。
   */
  observeUsage(usage: LanguageModelUsage | undefined, inc: number): void;
  /** Restore a measured anchor and attach the next estimated increment. */
  seedAnchor(real: number, inc: number): void;
  /**
   * 本步预测输入 token 数 = (锚 ?? 0) + 增量。无锚(冷启)→ 锚记 0,= 纯增量。门槛判断 / reduce 起点 / admin 遥测共用。
   * getter(每次读实时算):锚 / 增量随 `observeUsage` / `seedAnchor` 变,不是构造期常量(与 `CompactionEngine.budgetPolicy` 同款只读属性)。
   */
  readonly predictedTokens: number;
  /**
   * 门槛:predictedTokens(锚 + 增量)达到 / 超过 trigger 且未在抖动(连续无效 < 2);已 latch 时,仅当 predicted
   * 较上次尝试水位显著增长(有新内容进来)才重新放行。
   */
  shouldCompact(trigger: number): boolean;
  /**
   * 记录一次 reduce 的有效性(喂防抖计数)。`tokensAfter` = 削减后的落点尺寸;「前」值不传 —— reduce 恒从本状态的
   * `predictedTokens`(= 门槛 / reduce 起点)起削,故内部直接拿它当 before,免得调用方传一个与状态不符的值。
   * `tokensAfter >= predictedTokens`(无进展)也算无效。
   */
  recordReduction(tokensAfter: number): void;
  ineffectiveCount(): number;
  anchor(): number | null;
}

export function createCompactionState(): CompactionState {
  let prevRealTokens: number | null = null;
  let increment = 0;
  let ineffective = 0;
  let lastAttemptPredicted: number | null = null;

  const computePredictedTokens = (): number => Math.max(0, (prevRealTokens ?? 0) + increment);

  return {
    observeUsage(usage, inc) {
      increment = inc;
      const inputTokens = usage?.inputTokens;
      if (inputTokens == null || inputTokens <= 0) return;
      // 自己算 total,不用 `usage.totalTokens`:后者可选(number | undefined)且各 provider 语义不一(cache /
      // reasoning 折不折进去无统一约定)。inputTokens(整份 prompt)+ outputTokens(会追加进历史的产出)正好是
      // "带进下一轮的基底",定义由我们掌握、跨 provider 稳定;而 inputTokens 又是上面有效性判断的依据,顺手相加。
      prevRealTokens = inputTokens + (usage?.outputTokens ?? 0);
    },

    seedAnchor(real, inc) {
      prevRealTokens = real;
      increment = inc;
    },

    get predictedTokens() {
      return computePredictedTokens();
    },

    shouldCompact(trigger) {
      const predicted = computePredictedTokens();
      if (predicted < trigger) return false;
      if (ineffective < MAX_INEFFECTIVE_COMPACTIONS) return true;
      // latch 已触发:防抖只该挡"重压**没变的**内容"。若自上次尝试以来 predicted 显著增长(> 上次水位 × (1+ratio)),
      // 说明有**新内容**进来 —— 新内容是可约的,不该被"旧内容压不动"的 latch 连坐。放行一次(不在此重置计数;是否有效
      // 由随后的 recordReduction 判定:有效则解锁,无效则 latch 维持、水位抬高,下次需更多新增长才再放行 → 无紧循环)。
      return lastAttemptPredicted != null && predicted > lastAttemptPredicted * (1 + INEFFECTIVE_SAVINGS_RATIO);
    },

    recordReduction(tokensAfter) {
      const before = computePredictedTokens();
      lastAttemptPredicted = before;
      const savings = before > 0 ? (before - tokensAfter) / before : 0;
      if (savings < INEFFECTIVE_SAVINGS_RATIO) ineffective += 1;
      else ineffective = 0;
    },

    ineffectiveCount() {
      return ineffective;
    },

    anchor() {
      return prevRealTokens;
    },
  };
}
