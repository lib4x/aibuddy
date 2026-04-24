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
   * 当前上下文 token 总量（= 最近一步 LLM 调用的 totalTokens）。
   *
   * 由应用层闭包到 `ZapvolContext.contextTokens`：agent-round 在 `onStepFinish` 里写入，
   * 每次 compact() 调用时读到的都是最新值。compaction 模块内部不持有 ZapvolContext，
   * 只通过这个 getter 取值，保持与业务层的单向解耦。
   *
   * 未注入（如纯单测）时 compact() 回落到 `estimateTokens(messages)` 兜底。
   */
  getContextTokens?: () => number | undefined;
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
// 轮次降级（机制零）
// ============================================================================

/**
 * raw round 的降级方案（预构建，step compactor 按序消费）。
 * 数组从旧到新排列，Rn-1 排最后。
 */
export interface RoundFallback {
  /** round 在 ModelMessage[] 中的起始索引 */
  start: number;
  /** 占多少条 ModelMessage */
  length: number;
  /** 替换为这条 summary */
  summaryMessage: ModelMessage;
  /** 替换后节省的 tokens */
  tokenReduction: number;
}

// ============================================================================
// 工具截断状态（机制一，跨步骤持久化）
// ============================================================================

/** 已截断的工具记录（跨步骤持久化 + 跨轮次持久化用作 index） */
export interface TruncationState {
  /**
   * 已截断的 toolCallId 集合（决策 index）。
   *
   * 三重作用：
   *   - 步骤内去重：避免对同一 tool 二次生成 + 落盘
   *   - 步骤内重放：step-compactor 每步前置从 .compact.json 缓存还原回压缩态，
   *                 保证跨步 byte-identical（AI SDK 不会把 prepareStep 输出写回累加器）
   *   - 跨轮次持久化：finalizeRound 持久化为 TaskMetadata.compactedToolIds，
   *                   次轮 restoreMessages 据此前置还原
   */
  tools: Set<string>;
  /** 累计节省的 tokens（观测用，不参与压缩决策） */
  totalReduction: number;
}

/**
 * Stage 压缩应用记录（跨步骤持久化 + 跨轮次持久化用作 index）。
 *
 * 与 TruncationState 对称：cache（.stage.json）只是潜在压缩内容，
 * applied 集合记录"本轮实际生效的 stage"，与 contextTokens 配对。
 *
 * 三重作用（同 TruncationState）：
 *   - 步骤内去重：避免同一 stage 二次 LLM 压缩
 *   - 步骤内重放：step-compactor 每步前置从 .stage.json 还原 assistant 为精简版 + summary
 *   - 跨轮次持久化：finalizeRound 写入 TaskMetadata.compactedStageIds
 */
export interface StageState {
  /** 本轮实际应用过 stage 摘要的 anchorToolCallId 集合（决策 index） */
  applied: Set<string>;
}

// ============================================================================
// Stage Grouping（机制二增强：按 write_todos 分组压缩）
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
 * compact() 的内部参数（由 createStepCompactor 构建，跨步骤共享）。
 *
 * 字段按"注入 → 共享边界 → 机制 0/1/2"分区，和 `step-compactor.ts` 文件级 doc 的
 * 机制编号对齐；每个机制内部再按 immutable plan → mutable runtime 排列。
 */
export interface StepCompactorOptions {
  // ── 外部依赖（注入）──────────────────────────────────────────
  /** 外部依赖（storage / createModel / logger / contextTokens getter 等）*/
  deps: CompactionDeps;

  // ── 前缀边界（所有机制共享，跳过这段不处理）────────────────
  /**
   * 入轮时已 summary 的 round 条数（immutable，plan-phase 决策）。
   *
   * 由 `checkpoint.compactedRounds.summarized` 继承：restoreMessages 将这些 round 替换为
   * 1 条 summary ModelMessage，嵌入 initialModelMessages 前缀。数值等于前缀里 summary
   * 消息的条数（每个 summarized round 产出恰好 1 条 summary，1:1 对应）。
   *
   * 派生：`effectiveSummarizedRoundCount = summarizedRoundCount + appliedFallbackCount`
   * —— 当前时刻的总 summary 前缀长度，compactor 跳过这段不处理。
   */
  summarizedRoundCount: number;

  // ── 机制零：轮次降级（compact() Phase 3）────────────────────
  /**
   * 轮次降级方案（immutable）。从旧到新排列；ORIGINAL 位置，applyFallbacks
   * 按 count 重放时自行推算 delta。
   */
  roundFallbacks: readonly RoundFallback[];
  /**
   * 运行时已消费的 fallback 数（单调递增，不可回退）。
   *
   * 每次 compact() 调用：
   *   (1) 从 raw stepMessages 调 applyFallbacks(roundFallbacks, appliedFallbackCount) 重放
   *   (2) 仍超预算则 ++ 并再次重放，直到达预算或用尽
   *
   * 用 count 而非"消费时从数组里 shift"：AI SDK 6 的 prepareStep 每步传入的
   * stepMessages 是 raw 态（返回值不写回累加器），shift 语义会让已降级的 round
   * 在下一步回到 raw。count-based 让每步从 raw 幂等重放到当前计数。
   *
   * 跨轮次持久化：finalizeRound 读取此值 + planCompactedRounds.summarized 合并后写入
   * TaskMetadata.compactedRounds.summarized，次轮 restoreMessages 据此对齐初始状态。
   */
  appliedFallbackCount: number;

  // ── 机制一：工具截断（compact() Phase 4）────────────────────
  /** 工具截断状态（已截断的 toolCallId + 累计节省量，跨步骤持久化）*/
  truncationState: TruncationState;

  // ── 机制二：LLM 摘要（compact() Phase 5）─────────────────────
  /** Stage 压缩应用状态（本轮已应用 stage 摘要的 anchorToolCallId）*/
  stageState: StageState;
  /** LLM 摘要冷却状态（防止短间隔重复摘要）*/
  summarizationCooldown: { lastSummaryTokens: number };
}
