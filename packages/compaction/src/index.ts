/**
 * Compaction 将稳定的 `task_message` 投影为有界的模型上下文：
 * RECONSTRUCT → NORMALIZE → REPLAY → GATE → REDUCE → SUMMARY → PROJECT。
 *
 * 生命周期：turn 起手恢复 snapshot；每个 step 按预算压缩；工具完成后预压；turn 结束时保存 usage anchor。
 * Snapshot 保存削减形态和 summary，offload 保存可回取的原始工具 I/O。
 *
 * 不变量：模型上下文有界；原始消息可恢复；压缩产物绝不写回 `task_message`。
 */

export { createCompactionEngine } from "./engine";
export type { CompactionEngine, StepCompactor } from "./engine";

export { saveTurnAnchor } from "./engine";
export type { SaveTurnAnchorParams, TurnEndContext } from "./engine";

export { createToolCompactor, createOnToolExecutionEnd } from "./tool-compactor";
export type { ToolCompactor } from "./tool-compactor";

export { createCompactionDeps } from "./contracts";

export type { CompactionDeps, CompactionStorage, CompactionRepos } from "./contracts";

export { estimateTokens } from "./utils/messages";

export { COMPACTION_SUMMARIZE_TIMEOUT_MS, DEFAULT_COMPACTION_CONTEXT_WINDOW } from "./config";

export type { BudgetPolicy } from "./budget";

export { normalizeParts } from "./normalize-parts";
export type { PartMessage, UIPart } from "./part-message";
export { ANCHOR_KEY } from "./snapshot/snapshot-store";

// Repository ports（PG/SQLite 实现在 server/desktop）。
export type {
  SnapshotRepository,
  SnapshotWrite,
  ToolCompactionRepository,
  StoredToolCompaction,
} from "./compaction-repository";

// Snapshot 数据模型。
export type {
  SnapshotEntry,
  PartSnapshot,
  SummarySnapshot,
  AnchorSnapshot,
  CompactionMethod,
  StepAddress,
} from "./snapshot/snapshot-types";

// 工具侧 compact/normalize 契约与 offload 路径。
export type {
  ToolCompactedResult,
  ToolCompactLlm,
  ToolCompactParams,
  ToolNormalizeParams,
  ToolCompactFn,
  ToolNormalizeFn,
  ToolHookProvider,
} from "./contracts";
export { OFFLOAD_DIR_TOOL, toolOffloadPath } from "./tool-compactor";

// Token 估算。
export { estimateToolsTokens } from "./token-utils";
export type { TokenEstimateInput } from "./token-utils";

// Admin 只读检视与 LLM 评测。
export { inspectCompaction } from "./inspect";
export type {
  CompactionInspection,
  CompactionInspectPart,
  CompactionPartState,
  CompactionSummaryGen,
  CompactionToolReduction,
  InspectCompactionOptions,
} from "./inspect";
export { streamCompactionEval } from "./evaluate";
export type { CompactionEvalInput } from "./evaluate";
