// ============================================================================
// Compaction 类型 —— rolling summary。
//
// `task_compaction` 存 rolling-summary 各代(见下方 RollingSummary);
// `task_compaction_log` 跟踪异步 fold job;`task_tool_compaction` 是 step 级工具
// 压缩审计。当前作用域仅 task(`taskId`);未来 chat 扩展可泛化为 `scopeId`。
// ============================================================================

// ============================================================================
// 压缩引擎种类
// ============================================================================

/**
 * 压缩引擎种类 —— `rolling`(默认)/ `segmented`(实验)。
 * **由 composition root 注入**(经 config → deps),不读全局 env:全局 env 是
 * 进程级可变状态,在 per-task 工厂里读会跨任务串引擎(并发 / 并行)且不可测。
 *
 * **不变式 —— 同一 taskId 终身单引擎,read/write 必须同源。** `task_compaction`
 * 行不带引擎标记:行的语义完全由当前引擎的读策略决定(rolling 经 `findSummaryAtOrBefore`
 * 取**一条**累计摘要;segmented 经 `findSummariesUpTo` 取**一窗口**逐轮摘要)。**禁止
 * 中途切换某个 taskId 的引擎** —— 切换后新读路径会静默误读既有行(rolling 读 segmented
 * 行 → 丢历史;segmented 读 rolling 行 → 把每条累计摘要当逐轮渲染 → 冗余爆炸)。引擎种类
 * 在任务开始时即固定(落 task 行,见 {@link Task.compactionEngine}),整个生命周期读写同用一个。
 */
export type CompactionEngineKind = "rolling" | "segmented" | "v3";

/** 默认压缩引擎 —— 新任务与 legacy(null)都落到这里。 */
export const DEFAULT_COMPACTION_ENGINE: CompactionEngineKind = "rolling";

// ============================================================================
// 压缩 job(task_compaction_log)
// ============================================================================

export type CompactionJobStatus = "pending" | "processing" | "ready" | "failed";

/**
 * 一代摘要的**产出来源标记**(纯诊断 / provenance,不参与任何控制流)。fold 调模型
 * 是分层降级的:primary → fallback → 启发式兜底,本字段记录最终是哪一层产出的。
 *   - `primary`:主压缩模型(`deps.compactionModel`)产出。
 *   - `fallback`:primary 失败(网络 / 空响应 / 异常),退到 fallback 模型产出。
 *   - `heuristic`:两个 LLM tier 都失败 → 不调 LLM,延续上一份 summary、只推进确定性
 *     `visited` 映射(见 `fold.ts` 的 heuristic floor)。
 *
 * 落在 `RollingSummary` / `CompactionJobRow` 上,仅供日志 / 审计回看"这轮压缩是否降级",
 * 没有任何代码据其取值分支。LLM helper 只能返回 primary / fallback(见 `LlmTier`)。
 */
export type FallbackTier = "primary" | "fallback" | "heuristic";

export interface CompactionJobRow {
  taskId: string;
  assistantId: string;
  status: CompactionJobStatus;
  fallbackTier: FallbackTier | null;
  enqueuedAt: Date;
  processingAt: Date | null;
  completedAt: Date | null;
  attemptCount: number;
  error: string | null;
}

// ============================================================================
// Rolling Summary
//
// 每次 fold 一行 = 一代累计 rolling summary,锚定在最后折入的 assistant 消息上。
// 最新一行(id 最大)= 当前摘要。
//
// payload:
//   - `summary`:叙事梗概,由 LLM 产出(rolling 增量累计 / segmented 单轮)。
//   - `facts`(segmented):LLM 每轮抽取、读时代码 union 的并集知识账本(decision /
//     constraint / ruled_out / finding),每条带 `view_turn(assistantId)` 回取锚。
// ============================================================================

/**
 * 跨轮持久"知识"条目 —— segmented 引擎每轮 LLM 抽取、**读时代码 union** 的并集账本(Layer A)。
 * 装 agent **知道什么**(决策/约束/排除/事实),不装"做了什么"(对外动作是 turn outcome、其安全
 * 归工具护栏,不进账本)。`assistantId` 由代码补(LLM 不出),作 `view_turn(assistantId)` 回取锚。
 *
 * 合并语义按 category 分两类(见 `turn/facts.ts` 的 `mergeFacts`):
 *   - `ruled_out` —— **append-only**(各为独立失败,绝不去重折叠;丢一条 = 重新探索死路)。
 *   - `decision` / `constraint` / `finding` —— 按 `topic` 去重、recency 覆盖(可被后轮 supersede)。
 */
export interface FactEntry {
  category: "decision" | "constraint" | "ruled_out" | "finding";
  /** 短 kebab 主题键 —— 跨轮 supersede / 去重靠它碰撞(如 `"auth-strategy"`)。 */
  topic: string;
  /** 可信度 / 出处 —— acting on `assumed` 事实有风险,读侧据此决定是否复核。 */
  confidence: "verified" | "assumed" | "reported";
  /** terse 一行;concrete data(路径 / ID / hash / 错误)逐字内嵌。 */
  statement: string;
  /** 产出它的那一轮 assistant id —— `view_turn` 回取锚。代码补,LLM 不出。 */
  assistantId: string;
}

/**
 * 摘要的内容契约。
 * `summary` 是 LLM 撰写的叙事梗概(rolling 累计 / segmented 单轮)。
 * `facts` 是 segmented 的并集事实账本(可选 —— rolling 行 / 旧行为 undefined,读侧兜 `[]`;
 * rolling 把这些事实承载在 `summary` 叙事里)。
 */
export interface RollingSummaryPayload {
  summary: string;
  facts?: FactEntry[];
}

/**
 * 一代 rolling summary(重构后的 `task_compaction` 行)。
 * 仅追加 —— 每次 fold 插一行;最新(`id` 最大)即当前。
 */
export interface RollingSummary {
  id: number;
  taskId: string;
  /**
   * 本代折入的 assistant 轮(eager self-fold:anchor = R_n,即刚完成的那一轮)。
   * 同一 fold 事件下等于 `task_compaction_log.assistant_id`。读侧的近因滞后在 `pickReadAnchor` 里,不在这里。
   */
  assistantId: string;
  payload: RollingSummaryPayload;
  fallbackTier: FallbackTier | null;
  /**
   * 本次 summarize 调用的压缩模型 usage(成本核算用,**存原始 token、读时算成本**)。
   * heuristic floor(两 tier 都失败,未调 LLM)→ 全为 null。`cachedInputTokens` 单独存:
   * 缓存输入计价 ≈ 0.1×,不拆无法准确算成本。`modelId` 因不同模型单价不同,落库使每行自描述。
   */
  inputTokens: number | null;
  outputTokens: number | null;
  cachedInputTokens: number | null;
  modelId: string | null;
  createdAt: Date;
}

/** `commitSummary` 的入参 —— `id`/`createdAt` 在插入时分配。usage 字段缺省视为 null。 */
export interface NewRollingSummary {
  assistantId: string;
  payload: RollingSummaryPayload;
  fallbackTier: FallbackTier;
  inputTokens?: number | null;
  outputTokens?: number | null;
  cachedInputTokens?: number | null;
  modelId?: string | null;
}
