/**
 * 生产 A/B 分桶 —— 在**任务创建时**选定压缩引擎。选定值随即写入 `task.compaction_engine`
 * 并终身不变(见 `CompactionEngineKind` 不变式:同一 taskId 读/写必须同引擎)。
 *
 * 规则(fails open → `rolling`,与项目 `pickX` 约定一致):
 *   1. `explicit` 显式指定(内部工具 / benchmark / 请求体)优先,直接采用。
 *   2. 否则按 `rolloutPct` 灰度抽签:`draw`(默认 `Math.random()`)落在 `[0, pct)` → `segmented`,
 *      其余 → `rolling`。`pct ≤ 0` 全 `rolling`(默认,生产零影响);`pct ≥ 100` 全 `segmented`;
 *      非法 `pct` 当 0。
 *
 * **每任务独立抽签**:不需要可复算的哈希 —— 选定值在 create 时即持久化,「同一任务终身同
 * 引擎」由那一次落库保证,而非靠重复推导。`draw` 可注入,便于单测。
 */

import type { CompactionEngineKind } from "@zapvol/common";

export interface PickCompactionEngineOptions {
  /** 显式覆盖(请求体 / 内部调用)。给定即采用,跳过灰度。 */
  explicit?: CompactionEngineKind | null;
  /** 进入 `segmented` 的百分比 [0, 100]。默认场景由调用方从 env 读入。 */
  rolloutPct: number;
  /** [0, 1) 抽签值,默认 `Math.random()`。仅测试注入。 */
  draw?: number;
}

export function pickCompactionEngine(opts: PickCompactionEngineOptions): CompactionEngineKind {
  if (opts.explicit) return opts.explicit;
  const pct = Number.isFinite(opts.rolloutPct) ? Math.max(0, Math.min(100, opts.rolloutPct)) : 0;
  if (pct <= 0) return "rolling";
  if (pct >= 100) return "segmented";
  const draw = opts.draw ?? Math.random();
  return draw * 100 < pct ? "segmented" : "rolling";
}
