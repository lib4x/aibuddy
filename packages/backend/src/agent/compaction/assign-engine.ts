/**
 * 任务创建时选定压缩引擎 —— 选定值写入 `task.compaction_engine` 并终身不变
 * (见 `CompactionEngineKind` 不变式:同一 taskId 读/写必须同引擎)。
 *
 * 优先级 `explicit → env → 默认`:
 *   1. `explicit`   —— 请求体 / 内部调用显式指定(benchmark / 内部工具),最高优先。
 *   2. `COMPACTION_ENGINE` env —— 部署级默认覆盖(如全量灰度 `part`);非法值忽略。
 *   3. `DEFAULT_COMPACTION_ENGINE`(`turn`)—— 都没有时的兜底。fails open,与 `pickX` 约定一致。
 *
 * **只有这里可以读 env。** 引擎种类在任务创建时读一次并冻结进 task 行;per-turn 的
 * `createCompactionEngine` 绝不读 env —— 进程级可变状态在 per-task 工厂里读会跨任务 / 跨轮串引擎
 * (并发 / 并行)、破坏"终身单引擎"不变式、且不可测(见 `CompactionEngineKind` 注释)。
 */

import { compactionEngineSchema, DEFAULT_COMPACTION_ENGINE, type CompactionEngineKind } from "@zapvol/common";

export interface PickCompactionEngineOptions {
  /** 显式指定(请求体 / 内部调用)。给定即采用,否则依次回落 env → 默认。 */
  explicit?: CompactionEngineKind | null;
}

export function pickCompactionEngine(opts: PickCompactionEngineOptions): CompactionEngineKind {
  // env 未设 / 非法 → safeParse 失败 → 回落默认(fails open)。
  const env = compactionEngineSchema.safeParse(process.env.COMPACTION_ENGINE);
  return opts.explicit ?? (env.success ? env.data : DEFAULT_COMPACTION_ENGINE);
}
