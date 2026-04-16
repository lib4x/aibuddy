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
   * 双重作用：
   *   - 步骤内：避免重复扫描已处理的 tool part
   *   - 跨轮次：finalizeRound 持久化为 TaskMetadata.compactedToolIds，次轮前置还原时用作"应用清单"
   */
  tools: Set<string>;
  /** 累计节省的 tokens（观测用，不参与压缩决策） */
  totalReduction: number;
}

/**
 * Stage 压缩应用记录（跨步骤持久化 + 跨轮次持久化用作 index）。
 *
 * 与 TruncationState 对称：cache（.stage.json）只是潜在压缩内容，
 * applied 集合记录"本轮实际生效的 stage"，与 lastContextTokens 配对。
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

/** compact() 的内部参数（由 createStepCompactor 构建，跨步骤共享） */
export interface StepCompactorOptions {
  /**
   * 前缀中的摘要消息数（不参与步骤内压缩）。
   *
   * 初始值来自 restoreMessages 的 initialMessageCount，每次 compactRounds
   * 消费一个 fallback（raw → summary）后递增，保证 messages.slice(initialCount)
   * 始终只包含活跃/未压缩区。
   */
  initialCount: number;
  /** LLM 摘要冷却状态 */
  summarizationCooldown: { lastSummaryTokens: number };
  /** 外部依赖 */
  deps: CompactionDeps;
  /** 轮次降级方案（从旧到新） */
  roundFallbacks: RoundFallback[];
  /** 工具截断状态 */
  truncationState: TruncationState;
  /** Stage 压缩应用状态 */
  stageState: StageState;
  /** 上一轮末尾的上下文 token 总量（精确值），steps 为 0 时作为初始 token 数 */
  lastContextTokens?: number;
  /**
   * 运行时 compactRounds 已消费的 fallback 数（最旧 → 新方向，raw → summary 降级）。
   *
   * 跨轮次持久化用：finalizeRound 读取此值 + planCompactedRounds.summarized 合并后写入
   * TaskMetadata.compactedRounds.summarized，次轮 restoreMessages 据此对齐初始状态。
   */
  roundCompactedCount: number;
}
