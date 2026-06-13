/**
 * Compaction 模块公开 API —— V6 rolling strategy。
 *
 * 形态:
 *   prefix     = [system: Task Context(rolling summary + touched)] + [R_n raw 窗口] + [tail]
 *   step-level = per-tool precompact(→ durable store)+ runner 从 store 重投影 + 最小 drop 兜底
 *   turn-end   = background rolling fold → RollingSummary row in task_compaction
 *
 * 状态归属:
 *   tool 压缩态                    task_tool_compaction(durable store,按 toolCallId,§0.1)
 *   跨 turn rolling summary        DB task_compaction(append-only)
 *
 * 入口:
 *   - buildTurnInput              turn 起手产出 modelMessages(读 task_compaction)
 *   - createToolCompactor         引擎无关:工具压缩 store 工厂(compact / findCompactedPart)
 *   - createOnToolCallFinish      引擎无关:experimental_onToolCallFinish 钩子(工具完成 → compact() 写 store)
 *   - createStepRunner            per-step 编排器(从 store 重投影)
 *   - runCompactionJob            turn 末 background fold job 入口(see turn-job.ts)
 */

// rolling 引擎位于 ./v1/(目录名为历史遗留,内容已是 rolling);此 barrel 聚合再导出。
// 共享层(types / context-window)留在 compaction/ 顶层。

// 压缩引擎策略接口 + 选择器 —— agent loop 只认这个,不直接碰 v1/v2 具体函数。
export { createCompactionEngine } from "./engine";
export type { CompactionEngine, StepCompactor } from "./engine";

// 高层编排 API
// prefix / read path —— 把 latest rolling summary 渲染进 turn 起手的 modelMessages
export { buildTurnInput } from "./v1/build-turn-input";
export { renderRollingSummary } from "./v1/format-context";
export { createStepRunner } from "./v1/runner";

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

// Turn 级 fold 工具(sanitize 输入)。rolling fold 本体经 turn-job 调用,不从此 barrel 暴露。
export { sanitizeForLLM } from "./v1/turn";

// Turn 末 background job 驱动(strategy-agnostic:加锁 / 排序 / 认领 / 提交)。
export {
  DeferredFoldError,
  pickTurnUserAndAssistant,
  runCompactionJob,
  type RunCompactionJobParams,
} from "./v1/turn-job";
