/**
 * Compaction 模块公开 API —— rolling strategy。
 *
 * 形态:
 *   prefix     = [user: Task Context(rolling summary + visited)] + [R_n raw 窗口] + [tail]
 *   step-level = per-tool precompact(→ durable store)+ runner 从 store 重投影 + 最小 drop 兜底
 *   turn-end   = background rolling summarization → RollingSummary row in task_compaction
 *
 * 状态归属:
 *   tool 压缩态                    task_tool_compaction(durable store,按 toolCallId)
 *   跨 turn rolling summary        DB task_compaction(append-only)
 *
 * 入口:
 *   - buildTurnInput              turn 起手产出 modelMessages(读 task_compaction)
 *   - createToolCompactor         引擎无关:工具压缩 store 工厂(compact / findCompactedPart)
 *   - createOnToolCallFinish      引擎无关:experimental_onToolCallFinish 钩子(工具完成 → compact() 写 store)
 *   - createStepRunner            per-step 编排器(从 store 重投影)
 *   - runCompactionJob            turn 末 background summarize job 入口(see v1/turn-job.ts)
 */

// rolling 引擎位于 ./v1/(目录名为历史遗留,内容已是 rolling);此 barrel 聚合再导出。
// 共享层(types / config 等)留在 compaction/ 顶层。

// 压缩引擎策略接口 + 选择器 —— agent loop 只认这个,不直接碰 v1/v2 具体函数。
export { createCompactionEngine } from "./engine";
export type { CompactionEngine, StepCompactor } from "./engine";

// 生产 A/B 分桶 —— 任务创建时选 engine(创建路径调用,选定值落 task.compaction_engine)。
export { pickCompactionEngine } from "./assign-engine";
export type { PickCompactionEngineOptions } from "./assign-engine";

// 高层编排 API
// prefix / read path —— 把 latest rolling summary 渲染进 turn 起手的 modelMessages。
export { buildTurnInput } from "./v1/build-turn-input";
export { renderRollingSummary } from "./v1/format-context";
// 读路径 raw/summary 选窗(引擎无关:两引擎的 buildTurnInput + 离线 ratio 标定器共用同一策略)。
export { pickReadAnchor, countKeptRawTurns } from "./read-window";
export { createStepRunner } from "./step-runner";

// Tool 压缩 store 工厂 + experimental_onToolCallFinish 钩子(引擎无关,agent-loop 直接构造)
export { createToolCompactor, createOnToolCallFinish } from "./tool-compactor";
export type { ToolCompactor } from "./tool-compactor";

// 工厂(共享:deps 契约,两个引擎的 caller 都用)
export { createCompactionDeps } from "./types";

// Tool data store 抽象(默认 sandbox 实现;app 层可注入 DB / R2 / 内存实现)
export { createSandboxToolDataStore } from "./data-store";

// 类型(共享 deps 契约)
export type { CompactionDeps, CompactionStorage, ToolDataStore, TurnInput } from "./types";

// Token 计数
export { estimateTokens } from "./utils/messages";

// Turn 级共享原语(引擎无关):turn 重建 + sanitize 输入。summarize 本体经各 driver 调用,不暴露。
export { pickTurnUserAndAssistant, sanitizeForLLM } from "./turn";

// Turn 末 rolling summarization job 驱动(rolling-specific:加锁 / 排序 / 认领 / 提交)。
export { DeferredSummarizeError, runCompactionJob, type RunCompactionJobParams } from "./v1/turn-job";

// V2 segmented compaction 驱动(独立压每轮,无 ordering)—— 仅 benchmark / 实验路径用。
export { runSegmentedCompactionJob, type RunSegmentedCompactionJobParams } from "./v2/turn-job";
