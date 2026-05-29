/**
 * Compaction 模块类型定义
 */

import type { LanguageModel, ModelMessage, UIMessage } from "ai";

import type { ZapvolUIMessage } from "@zapvol/common";

import type { ISandbox } from "../../infra/sandbox";
import type { Logger } from "../../logger";
import type { CompactionAuditService } from "../../services/compaction-audit-service";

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
   * 应用层闭包到 `ZapvolContext.lastStepTotalTokens`（run-agent-loop 在 onStepFinish 写入），
   * 每次 compact() 读到最新值；compaction 不持有 ZapvolContext，单向解耦。
   * 未注入时（纯单测）回落到 `estimateTokens(messages)`。
   */
  getLastStepTotalTokens?: () => number | undefined;
  /**
   * 注入 task_reminder 到下一 prepareStep 的回调(应用层闭包到 ZapvolContext.addReminder)。
   *
   * 用于 C4 K_RECENT 降级:当 stepCompactor 不得不折叠 K_RECENT 保护 round 时,
   * 通过此回调通知 agent "上一轮已折叠,如需细节请 read_file"。
   * 未注入时(纯单测)C4 仍执行,但不发 reminder。
   */
  addReminder?: (text: string) => void;
  /**
   * 资源去重(Tier C1)key 提取器 —— 按 toolName 找对应 ServerToolConfig 的 resourceKey 钩子。
   *
   * 应用层闭包到 `toolRegistry.getConfigByName(name)?.resourceKey?.(input)`。
   * 返回 string ⇒ 参与去重;返回 null / undefined ⇒ 该 tool 不参与 C1。
   * 未注入时(纯单测)整个 Tier C1 直接跳过。
   */
  resourceKeyOf?: (toolName: string, input: unknown) => string | null;
  /**
   * Compaction audit service —— fire-and-forget,记录压缩生产 + 应用事件到 DB。
   *
   * 用于可观察性 / 调优数据收集 / Path A race 频率监控等。
   * 未注入时(纯单测 / 不需 audit 场景)所有 producer 跳过 audit 调用。
   *
   * 详见 marketing doc § 整体执行模型 → 压缩审计。
   */
  auditService?: CompactionAuditService;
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
  addReminder?: (text: string) => void;
  resourceKeyOf?: (toolName: string, input: unknown) => string | null;
  auditService?: CompactionAuditService;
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
    addReminder: options.addReminder,
    resourceKeyOf: options.resourceKeyOf,
    auditService: options.auditService,
  };
}

// ============================================================================
// 对话轮次
// ============================================================================

/** 一轮对话:user + assistant pair(一来一回的原语)。meta 永远不进 round —— splitRoundsAndTail 已过滤。*/
export interface Round {
  user: Extract<ZapvolUIMessage, { role: "user" }>;
  assistant: Extract<ZapvolUIMessage, { role: "assistant" }>;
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
 * onFinish 跑过压缩 LLM 生成 `RoundSummary`;本类型是 runtime 载体,附带应用所需的位置
 * 元信息(roundStart)。step-compactor `applyRoundReplacements` 据此切片定位 + slot-in。
 *
 * 数组从旧到新排列。形态约定见 `applyRoundReplacements`。
 */
export interface RoundReplacement {
  /** 逻辑 round 索引（0-based;R_1 → idx 0）。跨轮稳定,dropped round 不影响。*/
  roundIndex: number;
  /** 被替换 round 的 assistant message id —— finalizeRound 写压缩标记时用 */
  assistantId: string;
  /** raw user 在 UIMessage[] 数组中的位置;raw assistant 在 roundStart + 1。单轮内有效。*/
  roundStart: number;
  /**
   * 用来替换 raw assistant 的 framework summary。**assistant-role**:
   * 与 raw user 严格 U/A 交替,避免 toModelMessages 触发 mergeConsecutiveSameRole。
   */
  assistantSummary: UIMessage;
  /** assistant tokens 替换为 summary 的节省量(粗估)。*/
  tokenReduction: number;
  /** RoundSummary 的精确 originalTokens(来自 MessageCompaction)。写压缩标记时用。 */
  originalTokens: number;
  /** RoundSummary 的精确 summaryTokens(来自 MessageCompaction)。写压缩标记时用。 */
  summaryTokens: number;
}

// ============================================================================
// Tier Ct 运行时状态(轮内内存,HITL 跨 loop 通过 inProgressRound 持久化)
// ============================================================================

/**
 * Tier Ct 运行时状态。
 *
 * `compactedParts` 是 in-memory Map<toolCallId, CompactedPart>,**单一权威**
 * 压缩态数据源(Phase R 重放 / live 压缩 / D1 drop 全用它)。
 *
 * 生命周期:
 * - 跨 step:stepCompactor 闭包内存共享
 * - 跨 HITL loop(同 round):task.metadata.inProgressRound.toolCompactions 序列化持久化
 * - 跨 round:**不**共享(R_{n-1} 在下轮 raw 进 prefix;超 trigger 直接 Cr 折叠救场)
 *
 * 沙箱仅留 raw tool data(`{toolCallId}.json`)供 agent `read_file` 回溯,**不参与 replay**。
 */
export interface ToolCompaction {
  /** toolCallId → 压缩后的 ToolUIPart。Phase R replay 时直接套用。*/
  compactedParts: Map<string, unknown>;
  /** 累计节省 tokens(观测用,不参与决策) */
  totalReduction: number;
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
 * 字段按"注入 → 共享边界 → Tier Cr → Ct"分区，每 tier 内 immutable plan → mutable runtime。
 * 派生：prefix UIMessage 数 = `(summarizedRoundCount + roundCompaction.appliedCount) * ROUND_UI_SPAN`。
 *
 * **v2 设计**：Cs 段级摘要已删除，stageCompaction 字段移除。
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
  /**
   * `roundReplacements[protectedFromIndex..length)` 是 K_RECENT 保护的(仅 C4 可激活)。
   * C3 (Cr 主释放) 只激活 `[0, protectedFromIndex)`。
   */
  protectedFromIndex: number;
  /** mutable runtime：counter（持久化主索引）+ entries（runtime-only） */
  roundCompaction: RoundCompaction;

  // ── Tier Ct：工具压缩 ────────────────────────────────────────
  toolCompaction: ToolCompaction;
}

// ============================================================================
// Cr 运行时状态(Tier Cr)
// ============================================================================

/**
 * Tier Cr 运行时状态:单调递增 counter。
 *
 * `appliedCount`:step 内激活的 RoundReplacement 数(自 stepCompactor 起手累积)。
 * 每步 compact() 从 raw 调 applyRoundReplacements(count) 重放 —— AI SDK 6 prepareStep
 * 不写回累加器,count-based 让每步从 raw 幂等到当前数。
 *
 * 跨轮持久化主索引:finalizeRound 读此值 + setupCompactedRounds.summarized 合并写
 * TaskMetadata.compactedRounds.summarized。
 */
export interface RoundCompaction {
  appliedCount: number;
}
