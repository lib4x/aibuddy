/**
 * 【入口 api】Compaction 模块公开 API + 规范模型(SSOT)。
 *
 * ── 一句话 ────────────────────────────────────────────────────────────────
 * Compaction 是**一条漏斗**,在**四个生命周期点**各跑一次,在**两个 store** 间搬运 parts,守住**三条不变量**。
 * 主轴是漏斗(见 ADR 0003);生命周期 / 存储 / 依赖层都是它的交叉引用。术语规范定义见 `agent/CONTEXT.md`。
 *
 * ── 一条漏斗(怎么收敛) ──────────────────────────────────────────────────
 *   RECONSTRUCT → NORMALIZE → REPLAY → [门槛] → REDUCE → FOLD → PROJECT
 *   restore(turn 起手)= 砍掉 [门槛]→REDUCE→FOLD 尾巴的特例(只 replay + project);
 *   step          = 跑完整漏斗。二者是同一条漏斗的两个入口,不是两条流程。
 *
 * ── 四个生命周期点(何时跑) ──────────────────────────────────────────────
 *   ① turn 起手   buildTurnInput/runPreflight —— restore:恢复有界 M0(Rolling summary + Raw window)
 *   ② 每一步      createStepCompactor.apply   —— 完整漏斗:门槛过了才 REDUCE / FOLD
 *   ③ 工具完成    onToolExecutionEnd          —— 急切预压:Offload 裸 I/O,供 ② 的 REDUCE 读回
 *   ④ turn 末     saveTurnAnchor              —— 写跨-turn anchor,供下一轮 ① 种入
 *
 * ── 两个 store(状态在哪) ────────────────────────────────────────────────
 *   Snapshot       task_compaction_snapshot     内容寻址:削减记录 + Rolling summary + anchor(durable)
 *   Offload 文件   compacted_outputs/(沙箱)     Offload 的裸 I/O(CompactionStorage.write 写、view_tool_call 读;路径见 agent/tool-offload-path)
 *
 * ── 三条不变量(为什么可信) ──────────────────────────────────────────────
 *   ① 有界     输出 M0 不随历史增长 —— Fold 是地板,恒可把老前缀卷进 Rolling summary
 *   ② 可恢复   没有真丢 —— 削减态带 Offload 指针,裸件留在不可变 task_message
 *   ③ 不写回   压缩产物**绝不**落进消息流(铁律 1);渲染期 prefix role=user 非 system
 *
 * ── 角色分类(每个文件恰好一个,见各文件头首行标签) ──────────────────────
 *   表示 representation  part-message · utils/*
 *   store               snapshot/* · (offload 路径约定见 agent/tool-offload-path)
 *   机制 mechanism       reducers · tool-compactor
 *   策略 policy          budget · config · compaction-state
 *   编排 orchestration   engine(含 turn-末 saveTurnAnchor)· compact · normalize-parts
 *   内省 introspection   inspect · evaluate
 */

// 压缩引擎接口 —— agent loop 只认这个,不直接碰引擎内部函数。
export { createCompactionEngine } from "./engine";
export type { CompactionEngine, StepCompactor } from "./engine";

// turn 末收尾 —— 引擎的 turn-末副作用(独立 export,不挂接口;caller 在消息落库后直接调,写跨 turn 锚)。
export { saveTurnAnchor } from "./engine";
export type { SaveTurnAnchorParams, TurnEndContext } from "./engine";

// Tool 压缩 store 工厂 + onToolExecutionEnd 钩子(agent-loop 直接构造)
export { createToolCompactor, createOnToolExecutionEnd } from "./tool-compactor";
export type { ToolCompactor } from "./tool-compactor";

// 工厂(共享:deps 契约)
export { createCompactionDeps } from "./types";

// 类型(共享 deps 契约)
export type { CompactionDeps, CompactionStorage, CompactionRepos } from "./types";

// Token 计数
export { estimateTokens } from "./utils/messages";

// 压缩 floor soft-timeout(= agent-loop 给 stepMs 追加的压缩津贴)
export { COMPACTION_SUMMARIZE_TIMEOUT_MS, DEFAULT_COMPACTION_CONTEXT_WINDOW } from "./config";

// Budget policy — agent-loop reads this to size the per-step context budget.
export type { BudgetPolicy } from "./budget";

// Lower-level pieces used by cross-boundary integration tests (compaction × tools).
export { normalizeParts } from "./normalize-parts";
export type { PartMessage, UIPart } from "./part-message";
export { ANCHOR_KEY } from "./snapshot/snapshot-store";

// ── Repository ports (compaction-domain; PG/SQLite impls live in server/desktop) ──
export type { SnapshotRepository, ToolCompactionRepository, StoredToolCompaction } from "./compaction-repository";

// ── Snapshot data model ──
export type {
  SnapshotEntry,
  PartSnapshot,
  SummarySnapshot,
  AnchorSnapshot,
  CompactionMethod,
  StepAddress,
} from "./snapshot/snapshot-types";

// ── Tool-compaction hook contract (tools declare compact/normalize) + offload path ──
export type {
  ToolCompactedResult,
  ToolCompactLlm,
  ToolCompactParams,
  ToolNormalizeParams,
  ToolCompactFn,
  ToolNormalizeFn,
  ToolHookProvider,
} from "./tool-hooks";
export { OFFLOAD_DIR_TOOL, toolOffloadPath } from "./tool-offload-path";

// ── Token estimation (context budgeting) ──
export { estimateToolsTokens } from "./token-utils";
export type { TokenEstimateInput } from "./token-utils";

// ── Read-only introspection + LLM-judge evaluation (admin task-detail Context tab) ──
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
