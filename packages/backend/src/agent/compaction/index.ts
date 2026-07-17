/**
 * Compaction 模块公开 API —— part unified-checkpoint 引擎(唯一实现)。
 *
 * 形态:
 *   prefix     = runPreflight 在裸历史上套回持久 summary + 各 part 削减态 → 有界 M0
 *   step-level = per-part reduce(shrink / fold),floor summarize 是唯一地板
 *   turn-end   = 写跨 turn 真实锚(meta:anchor),供下一 turn preflight 种入
 *
 * 状态归属:
 *   tool 压缩态          task_tool_compaction(durable store,按 toolCallId)
 *   跨 turn checkpoint    task_compaction_snapshot(内容寻址 store)
 *
 * 入口:
 *   - createCompactionEngine      agent loop 只认这个接口(engine.buildTurnInput / createStepCompactor)
 *   - createToolCompactor         工具压缩 store 工厂(compact / findCompactedPart)
 *   - createOnToolExecutionEnd    onToolExecutionEnd 钩子(工具完成 → compact() 写 store)
 */

// 压缩引擎接口 —— agent loop 只认这个,不直接碰引擎内部函数。
export { createCompactionEngine } from "./engine";
export type { CompactionEngine, StepCompactor } from "./engine";

// turn 末收尾 —— 从引擎脱出的独立副作用(caller 在消息落库后直接调,写跨 turn 锚)。
export { finalizeTurnCompaction } from "./finalize";
export type { FinalizeTurnCompactionParams, TurnEndContext } from "./finalize";

// Tool 压缩 store 工厂 + onToolExecutionEnd 钩子(agent-loop 直接构造)
export { createToolCompactor, createOnToolExecutionEnd } from "./tool/tool-compactor";
export type { ToolCompactor } from "./tool/tool-compactor";

// 工厂(共享:deps 契约)
export { createCompactionDeps } from "./types";

// Tool data store 抽象(默认 sandbox 实现;app 层可注入 DB / R2 / 内存实现)
export { createSandboxToolDataStore } from "./tool/tool-data-store";

// 类型(共享 deps 契约)
export type { CompactionDeps, CompactionStorage, ToolDataStore, CompactionRepos } from "./types";

// Token 计数
export { estimateTokens } from "./utils/messages";

// 压缩 floor soft-timeout(= agent-loop 给 stepMs 追加的压缩津贴)
export { COMPACTION_SUMMARIZE_TIMEOUT_MS } from "./config";

// sanitize 输入(共享 util)。
export { sanitizeForLLM } from "./utils/sanitize";
