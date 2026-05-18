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
   * 应用层闭包到 `ZapvolContext.lastStepTotalTokens`（start-agent-round 在 onStepFinish 写入），
   * 每次 compact() 读到最新值；compaction 不持有 ZapvolContext，单向解耦。
   * 未注入时（纯单测）回落到 `estimateTokens(messages)`。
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
  compactionFallbackModelId?: string;
  logger: Logger;
  getLastStepTotalTokens?: () => number | undefined;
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
    compactionFallbackModelId: options.compactionFallbackModelId,
    logger: options.logger,
    getLastStepTotalTokens: options.getLastStepTotalTokens,
  };
}

// ============================================================================
// 对话轮次
// ============================================================================

/** 一轮对话：user + assistant pair（一来一回的原语）。`RoundView` 是 UIMessage 派生视图。*/
export interface Round {
  user: ZapvolMessage;
  assistant: ZapvolMessage;
}

/** 带原始数组索引的轮次 */
export interface IndexedRound extends Round {
  userIdx: number;
  assistantIdx: number;
}

// ============================================================================
// Round 替换池（Tier Cr 的预生成数据；orchestrator 准备，step-compactor 按需激活）
// ============================================================================

/**
 * Round 替换 —— 预先做好、用来替换某 round 内容的产物。生产侧 `round-precompact.ts` 在
 * onFinish 跑过压缩 LLM 生成 `RoundSummary`；本类型是 runtime 载体，附带应用所需的位置
 * 元信息（roundStart）。step-compactor `applyRoundReplacements` 据此切片定位 + slot-in。
 *
 * 命名对偶：`RoundReplacement`（待应用）↔ `CrEntry`（已应用，roundCompaction.applied）。
 * 数组从旧到新排列。形态约定见 `applyRoundReplacements`。
 */
export interface RoundReplacement {
  /** 逻辑 round 索引（0-based；R_1 → idx 0）。跨轮稳定，dropped round 不影响。*/
  roundIndex: number;
  /** raw user 在 UIMessage[] 数组中的位置；raw assistant 在 roundStart + 1。单轮内有效。*/
  roundStart: number;
  /**
   * 用来替换 raw assistant 的 framework summary。**assistant-role**：
   * 与 raw user 严格 U/A 交替，避免 toModelMessages 触发 mergeConsecutiveSameRole；
   * 与 Cs stage summary 内联 assistant.parts 形态一致。
   */
  assistantSummary: UIMessage;
  /** assistant tokens 替换为 summary 的节省量（粗估）。*/
  tokenReduction: number;
}

// ============================================================================
// Tier Ct / Cs 运行时状态（跨步骤持久化）
// ============================================================================

/**
 * Tier Ct 运行时状态。`applied` 字段名与 StageCompaction / RoundCompaction 对称。
 *
 * 三重作用：步骤内去重 + 步骤内重放（从 .compact.json 还原，跨步 byte-identical）+
 * 跨轮持久化（finalizeRound 写 TaskMetadata.compactedToolIds）。
 */
export interface ToolCompaction {
  applied: Set<string>;
  /** 累计节省 tokens（观测用，不参与决策） */
  totalReduction: number;
}

/**
 * Tier Cs 运行时状态。语义同 ToolCompaction（去重 + 重放 + 持久化），
 * 缓存走 .stage.json，持久化走 TaskMetadata.compactedStageIds。
 */
export interface StageCompaction {
  applied: Set<string>;
  /** 短间隔重复摘要冷却（防止短间隔 token 增长不足时重复 summarize） */
  cooldown: { lastSummaryTokens: number };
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
 * step-compactor 每步输出：压缩后的消息 + 稳定前缀边界。
 *
 * `compactedPrefixEnd` 是稳定前缀最后一条的下标，调用方据此放 Anthropic cacheControl 断点。
 * 特殊值 `-1` = 无压缩前缀（首轮或未触发 round degradation）。
 */
export interface CompactResult {
  messages: ModelMessage[];
  compactedPrefixEnd: number;
}

/**
 * Step-compactor 的闭包状态（createStepCompactor 构建，跨步骤共享）。
 *
 * 字段按"注入 → 共享边界 → Tier Cr → Ct → Cs"分区，每 tier 内 immutable plan → mutable runtime。
 * 派生：prefix UIMessage 数 = `(summarizedRoundCount + roundCompaction.appliedCount) * ROUND_UI_SPAN`。
 */
export interface StepCompactorState {
  // ── 外部依赖（注入）──────────────────────────────────────────
  deps: CompactionDeps;

  // ── 前缀边界（所有 tier 共享，跳过不处理）─────────────────────
  /**
   * 入轮时已 summary 的 round 条数（immutable，setup 阶段决策）。round 计数，非 UIMessage 计数。
   * 由 `checkpoint.compactedRounds.summarized` 继承。
   */
  summarizedRoundCount: number;

  // ── Tier Cr：整轮折叠 ────────────────────────────────────────
  /** immutable plan：orchestrator.buildResult 构建；从旧到新；roundStart 是 ORIGINAL UIMessage 位置 */
  roundReplacements: readonly RoundReplacement[];
  /** mutable runtime：counter（持久化主索引）+ entries（runtime-only） */
  roundCompaction: RoundCompaction;

  // ── Tier Ct：工具压缩 ────────────────────────────────────────
  toolCompaction: ToolCompaction;

  // ── Tier Cs：段级 LLM 摘要 ───────────────────────────────────
  stageCompaction: StageCompaction;
}

// ============================================================================
// Cr 轮摘要状态（Tier Cr）
// ============================================================================

/**
 * UIMessage 视图层 round 抽象（collectRounds / Cr 决策用）。
 * 与 `Round`（ZapvolMessage pair 原语）、`RoundSummary`（DB 存储）、
 * `RoundReplacement`（运行时替换载体）不同。
 */
export interface RoundView {
  /** 0-based 索引（R_1 → 0）*/
  index: number;
  userMsg: UIMessage;
  /** null = 当前 in-progress round（assistant 还在累积 parts）*/
  assistantMsg: UIMessage | null;
  totalTokens: number;
}

/**
 * Cr entry：覆盖一个或多个完整 round 的整轮折叠记录。
 *
 * **覆盖优先级链**：Cr override Cs override Ct override raw。
 *
 * **持久化**：内嵌 summaryMessage 全文进 DB（自包含），沙箱 .round.json 仅作
 * precompute hand-off / 调试冗余，丢失不影响 entry 使用。
 */
export interface CrEntry {
  /** entry 标识（"round_seg_{n}" 或 precompute id） */
  id: string;
  /** 覆盖的 round idx 范围（v1 first === last 逐 R） */
  roundRange: { first: number; last: number };
  /** 完整 UIMessage（含 framework summary text part），由生产侧决定 role。*/
  summaryMessage: UIMessage;
  /** 完整 round 内容落盘路径；仅供 agent re-read 用，恢复不依赖 */
  offloadPath: string;
}

/**
 * Tier Cr 运行时状态：counter + entries。
 *
 * `appliedCount`：单调递增，不回退。每步 compact() 从 raw 调
 * applyRoundReplacements(count) 重放——AI SDK 6 prepareStep 不写回累加器，
 * shift 语义会让已降级 round 下一步回到 raw；count-based 让每步从 raw 幂等到当前数。
 * 跨轮持久化主索引：finalizeRound 读此值 + setupCompactedRounds.summarized 合并写
 * TaskMetadata.compactedRounds.summarized。
 *
 * `applied`：步骤内去重（同 round 不重复应用）+ 重放前置还原；runtime-only。
 * 跨轮次持久化走 `appliedCount` 与 `TaskMetadata.compactedRounds = { summarized, dropped }`，
 * Cr 自包含 entry 序列化方案留 v2。
 */
export interface RoundCompaction {
  appliedCount: number;
  applied: Set<CrEntry>;
}
