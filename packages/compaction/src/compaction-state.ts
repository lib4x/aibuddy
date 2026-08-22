/**
 * 【策略 policy】压缩状态(compaction-state)—— 压缩过程在本 turn 的运行状态:实测锚 + 只估增量。跨 turn 经持久层恢复。
 * 门槛数字的来源,由编排层(compact)消费。注:是**过程**状态(跨 preflight + 每一步共享),不属于任何单个 Compactor。
 *
 * 门槛要尽量准地回答「上下文是否过 trigger」。整体 char 估会随对话变长累积误差。改为:锚定 provider 上一步的
 * **真实** `totalTokens`(= inputTokens + outputTokens,**含实测 output 与真实 overhead** —— 纯真实,不减),
 * 只估这一步**新增**的那截:
 *
 *     predictedTokens = prevRealTokens + increment
 *
 * - `prevRealTokens`:上一步实测的整份 prompt + output(`observeUsage` 从 usage 直接取,不需任何估算 —— output
 *   的 token 就在 `usage.outputTokens` 里,无需再估)。
 * - `increment`:**唯一**要估的量 —— 发出前拿不到真实值的那截:turn 内 = 工具结果(`estimateTokens(step.toolResults)`),
 *   turn 起手 = 新的用户输入。overhead / output 都在 prevRealTokens 里算真实,不进 increment。
 *
 * 冷启(尚无 usage,首 turn)→ 无实测锚,由调用方(`runPreflight`)种入**固定 overhead** 作锚 floor,
 * predictedTokens = overhead + 增量(新用户输入 char 估);种 0 会漏掉 step0 恒有的 overhead。
 *
 * `predictedTokens` 同时是 reduce 的**真实起点**:`reduceToBudget` 从它起算、边削边减每个 part 的削减量,故门槛与 reduce
 * 都不碰整数组裸估。本状态不持久 char 侧,跨 turn 只需存 `prevRealTokens` 一个数。
 *
 * 防抖:连续两次无效压缩(各省 <10%,或无进展)即停手,避免「压缩 → 没省 → 再压缩」死循环。**但只挡"重压没变的
 * 内容"** —— latch 后若 predicted 显著增长(有新内容进来,新内容可约),重新放行一次,不让"旧内容压不动"连坐封死整个
 * turn 的压缩(否则后续大工具结果不压 → 直接撞真·context-length)。
 *
 * 注:`outputTokens` 含**完整** thinking;`display:folded` 下只回传 summary,故 prevRealTokens 偏大约 (F−S)。
 * 单步、不累积(下一步实测重锚)、且偏安全(略早触发)。前期忽略;要精确可从 usage 减 `reasoningTokens`。
 *
 * 纯状态,无 IO。决策(压什么 / 压多远)在 `reduceToBudget` 里;这里只给门槛数字 + 记有效性。
 */

import type { LanguageModelUsage } from "ai";

/** 连续两次无效压缩 → 停止再试。 */
export const MAX_INEFFECTIVE_COMPACTIONS = 2;
/** 节省低于此占比即算无效压缩。 */
export const INEFFECTIVE_SAVINGS_RATIO = 0.1;

export interface CompactionState {
  /**
   * 喂本步真实 `usage` + 下一步 `inc`(增量 = 工具结果的 char 估)。锚 = `inputTokens + outputTokens`(含实测
   * output,不减 overhead)。onStepEnd 调:usage 立锚、inc 供下一步门控。
   */
  observeUsage(usage: LanguageModelUsage | undefined, inc: number): void;
  /** turn 起手:用持久化的真实锚值 `real`(= 上一 turn 的 `prevRealTokens`)种锚 + 本 turn `inc`(新用户输入的 char 估)。 */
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
  /** 连续无效次数 —— 日志 / 遥测用。 */
  ineffectiveCount(): number;
  /** 当前锚的真实 token 数(供 turn 末持久化);无锚 → null。 */
  anchor(): number | null;
}

export function createCompactionState(): CompactionState {
  let prevRealTokens: number | null = null; // 上一步实测的整份 prompt + output;无观测前为 null
  let increment = 0; // 自锚以来的新增量(工具结果 / 用户输入)的 char 估
  let ineffective = 0;
  // 上次 reduce 尝试时的 predicted 水位。latch(ineffective 满)后据它判断"自上次尝试以来 predicted 是否显著增长
  // (= 有新内容进来)";每次 recordReduction 更新。null = 尚未尝试过。
  let lastAttemptPredicted: number | null = null;

  // predictedTokens = (实测锚 ?? 0) + 增量 —— 门槛 / 校准 / 上报共用的唯一定义(冷启锚 null → 0,退化为纯增量)。
  // 内部帮手,getter 与 shouldCompact 共用一份;命名避开 getter 属性名。
  const computePredictedTokens = (): number => Math.max(0, (prevRealTokens ?? 0) + increment);

  return {
    observeUsage(usage, inc) {
      const inputTokens = usage?.inputTokens;
      if (inputTokens == null || inputTokens <= 0) return; // 冷 / 断连:锚不更新
      // 自己算 total,不用 `usage.totalTokens`:后者可选(number | undefined)且各 provider 语义不一(cache /
      // reasoning 折不折进去无统一约定)。inputTokens(整份 prompt)+ outputTokens(会追加进历史的产出)正好是
      // "带进下一轮的基底",定义由我们掌握、跨 provider 稳定;而 inputTokens 又是上面有效性判断的依据,顺手相加。
      prevRealTokens = inputTokens + (usage?.outputTokens ?? 0);
      increment = inc;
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
      const before = computePredictedTokens(); // reduce 的真实起点 = 本状态的 predictedTokens,不由调用方传入
      lastAttemptPredicted = before; // 记下本次尝试水位 —— latch 后据它判断"是否有新内容进来"(见 shouldCompact)
      const savings = before > 0 ? (before - tokensAfter) / before : 0;
      if (savings < INEFFECTIVE_SAVINGS_RATIO) ineffective += 1;
      else ineffective = 0; // 有效 → 重置
    },

    ineffectiveCount() {
      return ineffective;
    },

    anchor() {
      return prevRealTokens;
    },
  };
}
