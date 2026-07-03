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
 * 压缩引擎种类 —— 命名轴是**摘要最小单元的粒度**(两引擎都 restore + 滚动压缩,区别只在这):
 *   - `turn`(默认,`task_compaction` 累计摘要)—— 最小单元是整个 turn。
 *   - `part`(opt-in unified-checkpoint,独立的 `task_compaction_snapshot` 内容寻址 store)——
 *     单元下沉到 part(per-part swap/drop);仅耦合的 text/reasoning 退回 turn-span。
 *
 * 旧字面量 `rolling`/`v3` 已改名为 `turn`/`part`(dir `v1/`、`v3/` 与 DESIGN 沿用旧代号)。DB 里的
 * 历史 `rolling` 行读回后走引擎 switch 的 `default` → 仍是 `turn` 引擎(同源,安全);历史 `v3` 行见
 * 各 composition root 的数据迁移。
 *
 * **由 composition root 注入**(经 config → deps),不读全局 env:全局 env 是进程级可变状态,
 * 在 per-task 工厂里读会跨任务串引擎(并发 / 并行)且不可测。
 *
 * **不变式 —— 同一 taskId 终身单引擎,read/write 必须同源。** 引擎种类在任务开始时即固定
 * (落 task 行,见 {@link Task.compactionEngine}),整个生命周期读写同用一个;中途切换会让新读
 * 路径读不到旧引擎持久化的状态(turn 的 `task_compaction` vs part 的 `task_compaction_snapshot`)。
 */
export type CompactionEngineKind = "turn" | "part";

/** 默认压缩引擎 —— 新任务与 legacy(null)都落到这里。 */
export const DEFAULT_COMPACTION_ENGINE: CompactionEngineKind = "turn";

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
// 最新一行(id 最大)= 当前摘要。payload.summary 是 LLM 增量累计的叙事梗概。
// ============================================================================

/** 摘要的内容契约。`summary` 是 LLM 撰写的累计叙事梗概。 */
export interface RollingSummaryPayload {
  summary: string;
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
