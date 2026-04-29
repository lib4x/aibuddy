/**
 * Compaction 模块类型定义
 */

import type { LanguageModel, ModelMessage, UIMessage } from "ai";

import type { ZapvolMessage } from "@zapvol/common";
import type { TodoItem } from "@zapvol/common/tools/write-todos.tool";

import type { ISandbox } from "../../infra/sandbox";
import type { Logger } from "../../logger";

// 从 @zapvol/common 重导出
export type { RoundSummary, MessageCompaction, TaskMetadata } from "@zapvol/common";

// ============================================================================
// 依赖注入
// ============================================================================

/** 文件存储接口（沙箱 / 本地文件系统 / mock） */
export interface CompactionStorage {
  read(path: string): Promise<string | null>;
  write(path: string, content: string): Promise<void>;
}

/** Compaction 模块的外部依赖，由应用层注入 */
export interface CompactionDeps {
  /** 任务 ID（落盘路径前缀） */
  taskId: string;
  /** 文件存储 */
  storage: CompactionStorage;
  /** 创建语言模型实例 */
  createModel: (modelId: string) => LanguageModel;
  /** 主模型的上下文窗口大小（token 数） */
  contextWindow: number;
  /** 压缩 LLM 的模型 ID */
  compactionModelId: string;
  /** 压缩 LLM 的 fallback 模型 ID */
  compactionFallbackModelId?: string;
  /** Logger instance (injected by host, use noopLogger as default) */
  logger: Logger;
  /**
   * 上一步 LLM 调用的 `step.usage.totalTokens` 实测值。
   *
   * 由应用层闭包到 `ZapvolContext.lastStepTotalTokens`：agent-round 在 `onStepFinish`
   * 里写入，每次 compact() 调用时读到的都是最新值。compaction 模块内部不持有
   * ZapvolContext，只通过这个 getter 取值，保持与业务层的单向解耦。
   *
   * 未注入（如纯单测）时 compact() 回落到 `estimateTokens(messages)` 兜底。
   */
  getLastStepTotalTokens?: () => number | undefined;
}

/** Create CompactionDeps from sandbox + agent config */
export function createCompactionDeps(options: {
  taskId: string;
  sandbox: ISandbox;
  createModel: CompactionDeps["createModel"];
  contextWindow: number;
  compactionModelId: string;
  logger: Logger;
}): CompactionDeps {
  return {
    taskId: options.taskId,
    storage: {
      async read(path: string) {
        try {
          return (await options.sandbox.readFile({ path })).content;
        } catch {
          return null;
        }
      },
      async write(path: string, content: string) {
        await options.sandbox.writeFile({ path, content, createDirs: true });
      },
    },
    createModel: options.createModel,
    contextWindow: options.contextWindow,
    compactionModelId: options.compactionModelId,
    logger: options.logger,
  };
}

// ============================================================================
// 对话轮次
// ============================================================================

/** 一轮对话：user + assistant */
export interface ConversationRound {
  user: ZapvolMessage;
  assistant: ZapvolMessage;
}

/** 带原始数组索引的轮次 */
export interface IndexedRound extends ConversationRound {
  userIdx: number;
  assistantIdx: number;
}

// ============================================================================
// Cr 候选池（Tier Cr 的 precompute；orchestrator 准备，step-compactor 按需激活）
// ============================================================================

/**
 * Cr 候选 —— orchestrator 在 prepareInitialMessages 末为每个 raw 且有 RoundSummary 的 round 预构建一条。
 *
 * 命名对偶：`CrCandidate`（待激活，候选池）↔ `CrEntry`（已激活，roundCompactionState.applied）。
 * 数组从旧到新排列；step-compactor 的 Phase 5 按预算压力按序消费 candidate→entry。
 *
 * **UIMessage 层操作**：start/length/summary 都在 UIMessage 索引下，与 Ct/Cs 的 UIMessage
 * 处理对称（三个 tier 共用 UIMessage 回放层；ModelMessage 仅在 prepareInitialMessages / replayAll
 * 边界各转一次）。
 */
export interface CrCandidate {
  /** UIMessage[] 中的起始索引（该 round 的 user UIMessage 位置）*/
  startUI: number;
  /** 该 round 占用的 UIMessage 数（恒为 2：user + assistant）*/
  lengthUI: number;
  /** 替换该 round 用的 user-role UIMessage（含 summary text part）*/
  summaryUI: UIMessage;
  /** 替换后节省的 tokens（粗估，按 originalTokens - summaryTokens）*/
  tokenReduction: number;
  /**
   * 该 candidate 对应的逻辑 round 索引（0-based；R_1 → idx 0，状态机 §8.4.4.3）。
   *
   * 与 `startUI`（UIMessage 数组位置）的区别：startUI 是物理位置，roundIndex 是
   * 逻辑序号 —— 用于 CrEntry.roundRange 的语义化追踪 + 持久化 + 跨轮恢复。
   * orchestrator.buildResult 在迭代 rounds 时直接 set roundIndex = i。
   */
  roundIndex: number;
}

// ============================================================================
// 工具压缩状态（Tier Ct，跨步骤持久化，状态机 §7）
// ============================================================================

/** 已压缩的工具记录（跨步骤持久化 + 跨轮次持久化用作 index） */
export interface ToolCompactionState {
  /**
   * 本轮已应用 Ct 压缩的 toolCallId 集合（决策 index）。
   *
   * 字段名 `applied` 与 `StageState.applied` / `RoundCompactionState.applied` 对称
   * —— 三层 tier state 都用同一字段记录"本轮已处理的 X"。
   *
   * 三重作用：
   *   - 步骤内去重：避免对同一 tool 二次生成 + 落盘
   *   - 步骤内重放：step-compactor 每步前置从 .compact.json 缓存还原回压缩态，
   *                 保证跨步 byte-identical（AI SDK 不会把 prepareStep 输出写回累加器）
   *   - 跨轮次持久化：finalizeRound 持久化为 TaskMetadata.compactedToolIds，
   *                   次轮 prepareInitialMessages 据此前置还原
   */
  applied: Set<string>;
  /** 累计节省的 tokens（观测用，不参与压缩决策） */
  totalReduction: number;
}

/**
 * Stage 压缩应用记录（跨步骤持久化 + 跨轮次持久化用作 index）。
 *
 * 与 ToolCompactionState 对称：cache（.stage.json）只是潜在压缩内容，
 * applied 集合记录"本轮实际生效的 stage"，与 lastStepTotalTokens 配对。
 *
 * 三重作用（同 ToolCompactionState）：
 *   - 步骤内去重：避免同一 stage 二次 LLM 压缩
 *   - 步骤内重放：step-compactor 每步前置从 .stage.json 还原 assistant 为精简版 + summary
 *   - 跨轮次持久化：finalizeRound 写入 TaskMetadata.compactedStageIds
 */
export interface StageState {
  /** 本轮实际应用过 stage 摘要的 anchorToolCallId 集合（决策 index） */
  applied: Set<string>;
}

// ============================================================================
// Stage Grouping（Tier Cs 增强：按 write_todos 分组压缩）
// ============================================================================

type UIParts = UIMessage["parts"];

/** write_todos 分组中的 displayTodo 信息 */
export interface StageDisplayTodo {
  id: string;
  content: string;
  status: string;
}

/** 一组连续 parts，共享同一个 displayTodo 边界 */
export interface StageGroup {
  /** 该阶段的 displayTodo */
  displayTodo: StageDisplayTodo;
  /** 该组最后一个 write_todos 的 toolCallId（缓存键，AI SDK 生成，全局唯一） */
  anchorToolCallId: string;
  /** 该组包含的所有 parts（含 write_todos、工具调用、文本等） */
  parts: UIParts;
  /** 该组第一个 part 在原始 parts 数组中的索引 */
  startPartIndex: number;
  /** 该组是否已完成（有后续组 或 全部 todos 都已 done） */
  completed: boolean;
  /** 该组最后一个 write_todos 的完整 todos 快照 */
  todos: TodoItem[];
}

/** extractStageGroups 的返回结构 */
export interface StageGroupingResult {
  /** 所有分组（按顺序，最后一组可能是活跃未完成的） */
  groups: StageGroup[];
  /** 第一个 write_todos 之前的 parts（模型的开场思考等） */
  prefixParts: UIParts;
  /** 最后一个已完成 group 之后、活跃 group 之前的孤立 parts */
  suffixParts: UIParts;
  /** 是否检测到 write_todos 分组 */
  hasStages: boolean;
}

/** 单个已完成阶段的结构化摘要 */
export interface StageSummary {
  stageGoal: string;
  results: string[];
  fileChanges: Array<{ path: string; description: string }>;
  keyDecisions: string[];
}

/** 持久化缓存的阶段摘要（存储在 {taskId}/{toolCallId}.stage.json） */
export interface CachedStageSummary extends StageSummary {
  displayTodoId: string;
  todoContent: string;
}

// ============================================================================
// Step Compactor 配置
// ============================================================================

/**
 * step-compactor 每步的输出：压缩后的消息 + 稳定前缀边界。
 *
 * `compactedPrefixEnd` 是"已压缩/摘要前缀"最后一条消息的下标：
 *   messages[0..compactedPrefixEnd] 是跨 step 稳定的前缀（round 摘要等）
 *   messages[compactedPrefixEnd+1..] 是活跃 pending（会随 step 变化）
 *
 * 特殊值：`-1` 表示当前没有压缩前缀（首轮或未触发任何 round degradation）。
 *
 * 调用方（agent-round.ts）据此在正确位置放 Anthropic cacheControl 断点，
 * 替代 applyCacheControl 原本基于消息数的启发式中点。
 */
export interface CompactResult {
  messages: ModelMessage[];
  compactedPrefixEnd: number;
}

/**
 * Step-compactor 的闭包状态（由 createStepCompactor 构建，跨步骤共享）。
 *
 * 不是 Options（无可选旋钮），不是 Params（不是 per-call payload）—— 是 compactor 的
 * 持久化运行时状态，等价于"如果用 class 写就是实例字段"那部分。
 *
 * 字段按"注入 → 共享边界 → Tier Cr/Ct/Cs"分区，和 `step-compactor.ts` 文件级 doc 的
 * tier 顺序对齐；每个 tier 内部再按 immutable plan → mutable runtime 排列。
 */
export interface StepCompactorState {
  // ── 外部依赖（注入）──────────────────────────────────────────
  /** 外部依赖（storage / createModel / logger / lastStepTotalTokens getter 等）*/
  deps: CompactionDeps;

  // ── 前缀边界（所有 tier 共享，跳过这段不处理）────────────────
  /**
   * 入轮时已 summary 的 round 条数（immutable，setup 阶段决策）。
   *
   * 由 `checkpoint.compactedRounds.summarized` 继承：prepareInitialMessages 将这些 round 替换为
   * 1 条 summary ModelMessage，嵌入 initialModelMessages 前缀。数值等于前缀里 summary
   * 消息的条数（每个 summarized round 产出恰好 1 条 summary，1:1 对应）。
   *
   * 派生：`effectiveSummarizedRoundCount = summarizedRoundCount + appliedCrCount`
   * —— 当前时刻的总 summary 前缀长度，compactor 跳过这段不处理。
   */
  summarizedRoundCount: number;

  // ── Tier Cr：precompute candidate 池（compact() Phase 5）─────────
  /**
   * Cr 候选数组（immutable，由 orchestrator.buildResult 构建）。从旧到新排列；ORIGINAL
   * 位置（UIMessage 索引），applyCrCandidates 按 count 重放时自行推算 delta。
   */
  crCandidates: readonly CrCandidate[];
  /**
   * 运行时已激活的 candidate 数（单调递增，不可回退）。
   *
   * 每次 compact() 调用：
   *   (1) 从 raw stepMessages 调 applyCrCandidates(crCandidates, appliedCrCount) 重放
   *   (2) 仍超预算则 ++ 并再次重放，直到达预算或用尽
   *
   * 用 count 而非"激活时从数组里 shift"：AI SDK 6 的 prepareStep 每步传入的
   * stepMessages 是 raw 态（返回值不写回累加器），shift 语义会让已降级的 round
   * 在下一步回到 raw。count-based 让每步从 raw 幂等重放到当前计数。
   *
   * 跨轮次持久化：finalizeRound 读取此值 + setupCompactedRounds.summarized 合并后写入
   * TaskMetadata.compactedRounds.summarized，次轮 prepareInitialMessages 据此对齐初始状态。
   */
  appliedCrCount: number;

  // ── Tier Ct：工具压缩（compact() Phase 3，状态机 §7）──────────────
  /** 工具压缩状态（本轮已应用的 toolCallId + 累计节省量，跨步骤持久化）*/
  toolCompactionState: ToolCompactionState;

  // ── Tier Cs：段级 LLM 摘要（compact() Phase 4，状态机 §8.4.1）─────
  /** Stage 压缩应用状态（本轮已应用 stage 摘要的 anchorToolCallId）*/
  stageState: StageState;
  /** LLM 摘要冷却状态（防止短间隔重复摘要）*/
  summarizationCooldown: { lastSummaryTokens: number };

  // ── Tier Cr：整轮折叠 entries（compact() Phase 5，状态机 §8.4.4）──
  /** Cr 整轮折叠 entries 集（runtime-only；跨轮次持久化走 compactedRounds 计数）*/
  roundCompactionState: RoundCompactionState;
}

// ============================================================================
// Cr 轮摘要状态（Tier Cr，状态机 §8.4.4）
// ============================================================================

/**
 * UIMessage-level round 视图（状态机 §8.4.4.3 reference impl）。
 *
 * 每个 round = 一对 (user, assistant?)；assistantMsg 可为 null（当前 in-progress round）。
 * **注意**与 `RoundSummary` / `CrCandidate`（precompute 形态，round-precompact.ts）的语义区别：
 *   - 本类型：UIMessage 视图层抽象，用于 collectRounds / Cr 决策
 *   - RoundSummary：预生成的 round 摘要内容，存 DB / 沙箱
 */
export interface Round {
  /** Round 索引，从 0 起；R_1 → idx 0 */
  index: number;
  /** 该 round 的 user UIMessage（必有） */
  userMsg: UIMessage;
  /** 该 round 的 assistant UIMessage；null = 当前 in-progress round（还在累积 parts）*/
  assistantMsg: UIMessage | null;
  /** 该 round 总 token 数（user + assistant，countTokens 估算）*/
  totalTokens: number;
}

/**
 * Cr entry：覆盖一个或多个完整 round 的整轮折叠（状态机 §8.4.4.4 / §8.5.1）。
 *
 * **形态约定**（state-machine §8.5.1）：
 *   - `summaryMessage` 是**完整 user-role UIMessage**（不是 part）
 *   - 转 ModelMessage 后是独立 `{ role: "user", content: [{type:"text", text:"..."}] }`
 *   - LLM 视角："系统/用户告诉我之前发生过 X"
 *
 * **覆盖优先级链**：Cr override Cs override Ct override raw（state-machine §8.5.1）
 *
 * **持久化**（state-machine §9.7.1）：内嵌 summaryMessage 全文进 DB（自包含），
 * 沙箱 .round.json 仅作 precompute hand-off / 调试冗余，丢失不影响 entry 使用。
 */
export interface CrEntry {
  /** entry 标识（"round_seg_{n}" 或 precompute id） */
  id: string;
  /** 覆盖的 round idx 范围（v1 first === last 逐 R） */
  roundRange: { first: number; last: number };
  /** 完整 user-role UIMessage（含 summary text part）*/
  summaryMessage: UIMessage;
  /** 完整 round 内容落盘路径；仅供 agent re-read 用，恢复不依赖 */
  offloadPath: string;
}

/** 已应用 Cr 整轮折叠的步骤内记录（runtime-only；跨轮次持久化走 compactedRounds 计数）*/
export interface RoundCompactionState {
  /**
   * 已应用的 CrEntry 集合（步骤内决策 index）。
   *
   * 步骤内作用：
   *   - 去重：同 round 不重复应用 Cr
   *   - 重放：apply() 据此前置还原（与 Ct/Cs 同模式）
   *
   * 跨轮次持久化是计数语义（`TaskMetadata.compactedRounds = { summarized, dropped }`），
   * 不持久化具体 entries —— 状态机 §9.7.1 方案 B（Cr 完全自包含 entry 序列化）留 v2。
   */
  applied: Set<CrEntry>;
}
