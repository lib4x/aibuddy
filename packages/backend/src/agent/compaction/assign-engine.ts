/**
 * 任务创建时选定压缩引擎 —— 选定值写入 `task.compaction_engine` 并终身不变
 * (见 `CompactionEngineKind` 不变式:同一 taskId 读/写必须同引擎)。
 *
 * `rolling` 是默认;`v3`(unified-checkpoint)是 opt-in,只能经 `explicit` 显式选中
 * (内部工具 / benchmark / 请求体)——没有灰度抽签(v2 segmented A/B 下线后,rollout 已无目标)。
 * fails open → `rolling`,与项目 `pickX` 约定一致。
 */

import type { CompactionEngineKind } from "@zapvol/common";

export interface PickCompactionEngineOptions {
  /** 显式指定(请求体 / 内部调用)。给定即采用,否则回落默认 `rolling`。 */
  explicit?: CompactionEngineKind | null;
}

export function pickCompactionEngine(opts: PickCompactionEngineOptions): CompactionEngineKind {
  return opts.explicit ?? "rolling";
}
