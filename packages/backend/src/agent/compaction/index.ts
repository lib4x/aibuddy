/**
 * Compaction 模块公开 API —— decision-log strategy。
 *
 * 形态:
 *   prefix     = [system: decision context] + [R_{n-1} raw] + [R_n in-progress]
 *   step-level = Phase 1.5 promote / Phase 3 lazy compact / Phase 5a-5b drop / supersession dedup
 *   turn-end   = background extraction → CompactionEntry rows in task_compaction
 *
 * 状态归属:
 *   跨 step(loop 内)              stepRunner 闭包内存
 *   跨 stream() 续命(同 turn)     task.metadata.inFlightTurn 序列化
 *   跨 turn                        DB CompactionEntry(typed,append-only)+ supersession
 *
 * 入口:
 *   - buildLoopInput              turn 起手产出 modelMessages
 *   - createStepRunner            per-step 编排器
 *   - runCompactionExtraction     turn 末 background job 入口(see extraction/run.ts)
 *   - createToolPrecompactHook    per-tool 预压钩子(写 stepRunner 内存 byCallId Map)
 */

// 高层编排 API
export { buildLoopInput } from "./extraction";
export { createStepRunner } from "./runner";
export { pickInFlightTurnState } from "./checkpoint";

// Tool 层预压缩钩子(experimental_onToolCallFinish 用)
export { createToolPrecompactHook } from "./tool/precompact";

// 工厂
export { createCompactionDeps } from "./types";

// Tool data store 抽象(默认 sandbox 实现;app 层可注入 DB / R2 / 内存实现)
export { createSandboxToolDataStore } from "./tool/tool-data-store";

// 类型
export type { CompactionDeps, CompactionStorage, ToolDataStore, LoopInput } from "./types";

// Token 计数
export { estimateTokens } from "./utils/messages";

// Turn-end extraction — LLM(或 heuristic fallback)读完成 turn,emit CompactionEntry。
export {
  EXTRACTION_SYSTEM_PROMPT,
  buildExtractionUserPrompt,
  DeferredExtractionError,
  extractCompactionEntries,
  extractHeuristic,
  formatDecisionContext,
  pickTurnUserAndAssistant,
  resolveSupersessions,
  runCompactionExtraction,
  sanitizeForLLM,
  type ExtractCompactionEntriesParams,
  type RunCompactionExtractionParams,
} from "./extraction";
