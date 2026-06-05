/**
 * Compaction 模块类型定义
 */

import type { LanguageModel, ModelMessage } from "ai";

import type { ZapvolUIMessage } from "@zapvol/common";

import type { ISandbox } from "../../infra/sandbox";
import type { Logger } from "../../logger";
import type { CompactionAuditRepository } from "../../repositories/compaction-audit-repository";
import type { CompactionRepository } from "../../repositories/compaction-repository";
import type { ExtractionJobRepository } from "../../repositories/extraction-job-repository";
import { createSandboxToolDataStore, type ToolDataStore } from "./tool/tool-data-store";

// 从 @zapvol/common 重导出
export type { TaskMetadata } from "@zapvol/common";

// Tool data store 抽象再导出(单测 / app 层注入用)
export type { ToolDataStore } from "./tool/tool-data-store";
export { createSandboxToolDataStore } from "./tool/tool-data-store";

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
  /**
   * 工具 raw I/O 存储 —— promote / lazy compact / drop 写入,agent 通过 `read_file` 回取。
   *
   * 默认 sandbox 实现(`createSandboxToolDataStore`),可注入 DB / R2 / 内存替代实现。
   * 接口对称 (`write` + `read`) 但当前 `read_file` 工具仍直接走 sandbox.readFile —— 沙箱
   * 实现下 retrieval URI 就是沙箱 path,行为等价。
   */
  toolDataStore: ToolDataStore;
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
   * 应用层闭包到 `ZapvolContext.prevStepTotalTokens`（run-agent-loop 在 onStepFinish 写入），
   * 每次 compact() 读到最新值；compaction 不持有 ZapvolContext，单向解耦。
   * 未注入时（纯单测）回落到 `estimateTokens(messages)`。
   */
  getPrevStepTotalTokens?: () => number | undefined;
  /**
   * 注入 task_reminder 到下一 prepareStep 的回调(应用层闭包到 ZapvolContext.addReminder)。
   *
   * 用于 K_RECENT **软警告**(Phase 4.5 ≤ trigger):告知 agent 预算逼近 stop 阈值,
   * 让它主动收尾、缩短 tool input。这是 forward-looking 行为信号 —— prefix 里
   * 没有运行时预算数字,模型必须靠 reminder 才能感知到。
   *
   * **硬降级不走此回调**:K_RECENT 真替换发生时,RunSummary 已经在 prefix 里(含
   * results/fileChanges/facts/keyDecisions 自给自足),再发 reminder 是冗余元叙述。
   * 模型读消息流自然知道,不需要额外通知。
   *
   * 未注入时(纯单测)软警告路径仍执行,但不发 reminder。
   */
  addReminder?: (text: string) => void;
  /**
   * 资源去重(dedupe)key 提取器 —— 按 toolName 找对应 ServerToolConfig 的 resourceKey 钩子。
   *
   * 应用层闭包到 `toolRegistry.getConfigByName(name)?.resourceKey?.(input)`。
   * 返回 string ⇒ 参与去重;返回 null / undefined ⇒ 该 tool 不参与 dedupe。
   * 未注入时(纯单测)整个 dedupe 直接跳过。
   */
  resourceKeyOf?: (toolName: string, input: unknown) => string | null;
  /**
   * System prompt 的实测 token 数。
   *
   * runAgentLoop 起手 build instructions 之后 `estimateTokens(instructions)` 测得;
   * 让 `computeBudget` 用真实值算 W_eff,不再走 SYSTEM_TOKENS_DEFAULT (10K)。
   *
   * 未注入时(纯单测)`computeBudget` 回落到 SYSTEM_TOKENS_DEFAULT。
   */
  systemTokens?: number;
  /**
   * Tools 定义的实测 token 数。
   *
   * runAgentLoop 起手 instantiate tools 之后 `estimateTokens(tools)` 测得;
   * 让 `computeBudget` 用真实值算 W_eff,不再走 TOOLS_TOKENS_DEFAULT (5K)。
   *
   * 未注入时(纯单测)`computeBudget` 回落到 TOOLS_TOKENS_DEFAULT。
   */
  toolsTokens?: number;

  // --------------------------------------------------------------------------
  // compaction repos Optional —
  // M2+ extraction worker / M3+ prefix-builder / M4+ audit recording do.
  //
  // See `.claude/design/compaction-decision-log.md` §4.6.
  // --------------------------------------------------------------------------

  /**
   * Step-level tool 保护数(S_{n-N})—— decision-log path 的 dropTools 用此切分 Phase 5a / 5b。
   * 不传时回落到 `PROTECTED_RECENT_TOOLS_DEFAULT`(5)。
   * path(deps.compactionRepo 未注入)忽略此字段。
   */
  protectedRecentTools?: number;

  /** Append-only compaction entries (data table) — wired in composition root. */
  compactionRepo?: CompactionRepository;
  /** Extraction job state (process table) — wired in composition root. */
  extractionJobRepo?: ExtractionJobRepository;
  /** Step-level tool-compaction audit trail — wired in composition root. */
  compactionAuditRepo?: CompactionAuditRepository;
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
  getPrevStepTotalTokens?: () => number | undefined;
  addReminder?: (text: string) => void;
  resourceKeyOf?: (toolName: string, input: unknown) => string | null;
  systemTokens?: number;
  toolsTokens?: number;
  protectedRecentTools?: number;
  compactionRepo?: CompactionRepository;
  extractionJobRepo?: ExtractionJobRepository;
  compactionAuditRepo?: CompactionAuditRepository;
}): CompactionDeps {
  const storage: CompactionStorage = {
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
  };
  return {
    taskId: options.taskId,
    storage,
    toolDataStore: createSandboxToolDataStore({ storage, taskId: options.taskId, logger: options.logger }),
    createModel: options.createModel,
    contextWindow: options.contextWindow,
    compactionModelId: options.compactionModelId,
    compactionFallbackModelId: options.compactionFallbackModelId,
    logger: options.logger,
    getPrevStepTotalTokens: options.getPrevStepTotalTokens,
    addReminder: options.addReminder,
    resourceKeyOf: options.resourceKeyOf,
    systemTokens: options.systemTokens,
    toolsTokens: options.toolsTokens,
    protectedRecentTools: options.protectedRecentTools,
    compactionRepo: options.compactionRepo,
    extractionJobRepo: options.extractionJobRepo,
    compactionAuditRepo: options.compactionAuditRepo,
  };
}

// ============================================================================
// 对话轮次
// ============================================================================

/** 一轮对话:user + assistant pair(一来一回的原语)。meta 永远不进 turn。 */
export interface Turn {
  user: Extract<ZapvolUIMessage, { role: "user" }>;
  assistant: Extract<ZapvolUIMessage, { role: "assistant" }>;
}

// ============================================================================
// LoopInput —— buildLoopInput 输出
// ============================================================================

/**
 * prefix builder 输出:[system: decision context] + [R_{n-1} raw] + [R_n in-progress]。
 * 仅含 modelMessages,不再有 的 replacements / protectedStart / setupDecisions 概念。
 */
export interface LoopInput {
  modelMessages: ModelMessage[];
}

// ============================================================================
// Tool precompact 运行时状态(轮内内存,跨 stream() 续命通过 inFlightTurn 持久化)
// ============================================================================

/**
 * Tool precompact 运行时状态 —— **两级 Map**:Eager Compute + Lazy Apply + Sticky 设计。
 *
 * `pendingByCallId`:onToolCallFinish 预压完已就绪、但**未应用**到 prefix 的工具。
 * raw 仍在 messages 里、未 offload。等 Phase 1.5 promote 决策套用。
 *
 * `appliedByCallId`:已套用 sticky 的工具,Phase R 每步 byte-identical 重放都套这一份。
 * raw 已 offload 到 ToolDataStore,内存里只剩 compactedPart。
 *
 * **promote 触发 = Phase 1.5(预算 > stop)**:从 pending 按 insertion order(oldest first)
 * 逐个升级到 applied,每次升级调 `toolDataStore.write(toolCallId, raw)` + 重估剩余预算,
 * `currentTokens <= stop` 立刻停 → 保留最近 raw。
 *
 * **turn 末**:剩余 pending 全量 promote(跨 turn prevTurn 持久化形态一致)。
 *
 * 生命周期:
 * - 跨 step:stepRunner 闭包内存共享
 * - 跨 stream() 续命(同 turn):**只持久化 applied**(`task.metadata.inFlightTurn.toolCompactions`)。
 * pending 不持久化 —— resume 后 raw 仍在 messages,若预算紧 Phase 3 lazy 重压一次。
 * (jsonb 键 toolCompactions 保留向后兼容;新代码内部用 appliedByCallId)
 * - 跨 turn:**不**共享(R_{n-1} 在下轮 raw 进 prefix;超 trigger 直接 turn replace 救场)
 *
 * raw tool data 由 ToolDataStore 接口存储(默认沙箱实现),供 agent `read_file` 回溯,**不参与 replay**。
 */
export interface ToolPrecompactState {
  /** toolCallId → 已 promote sticky 应用的 CompactedPart。Phase R replay 每步套这一份。*/
  appliedByCallId: Map<string, unknown>;
  /**
   * toolCallId → 预压完待 promote 的 CompactedPart。raw 仍在 messages,未 offload。
   * Phase 1.5 按 insertion order 增量提升到 applied;turn 末全量提升。
   */
  pendingByCallId: Map<string, unknown>;
  /** 累计节省 tokens(观测用,不参与决策;计入 applied + Phase 5 drop)*/
  savedTokens: number;
}

// ============================================================================
// Step Runner 配置
// ============================================================================

/**
 * step-runner 每步输出:压缩后的消息 + 稳定前缀边界。
 *
 * `stablePrefixEnd` 是稳定前缀最后一条的下标,调用方据此放 Anthropic cacheControl 断点。
 * 特殊值 `-1` = 无压缩前缀(首轮或未触发 turn degradation)。
 */
export interface CompactResult {
  messages: ModelMessage[];
  stablePrefixEnd: number;
}

/**
 * Step-runner 的闭包状态(createStepRunner 构建,跨步骤共享)。
 * :只保留 tool-level precompact 状态。
 */
export interface StepRunnerState {
  deps: CompactionDeps;
  precompactState: ToolPrecompactState;
}
