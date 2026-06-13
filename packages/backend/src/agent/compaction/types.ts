/**
 * Compaction 模块类型定义
 */

import type { LanguageModel, ModelMessage } from "ai";

import type { ZapvolUIMessage } from "@zapvol/common";

import type { ISandbox } from "../../infra/sandbox";
import type { Logger } from "../../logger";
import type { CompactionJobRepository } from "../../repositories/compaction-job-repository";
import type { CompactionRepository } from "../../repositories/compaction-repository";
import type { ToolCompactionRepository } from "../../repositories/tool-compaction-repository";
import { getCompactionContextWindow } from "./context-window";
import { createSandboxToolDataStore, type ToolDataStore } from "./data-store";

// 从 @zapvol/common 重导出
export type { TaskMetadata } from "@zapvol/common";

// Tool data store 抽象再导出(单测 / app 层注入用)
export type { ToolDataStore } from "./data-store";
export { createSandboxToolDataStore } from "./data-store";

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
   * agentLoop 起手 build instructions 之后 `estimateTokens(instructions)` 测得;
   * 让 `computeBudget` 用真实值算 W_eff,不再走 SYSTEM_TOKENS_DEFAULT (10K)。
   *
   * 未注入时(纯单测)`computeBudget` 回落到 SYSTEM_TOKENS_DEFAULT。
   */
  systemTokens?: number;
  /**
   * Tools 定义的实测 token 数。
   *
   * agentLoop 起手 instantiate tools 之后 `estimateTokens(tools)` 测得;
   * 让 `computeBudget` 用真实值算 W_eff,不再走 TOOLS_TOKENS_DEFAULT (5K)。
   *
   * 未注入时(纯单测)`computeBudget` 回落到 TOOLS_TOKENS_DEFAULT。
   */
  toolsTokens?: number;

  // --------------------------------------------------------------------------
  // compaction repos Optional —
  // M2+ extraction worker / M3+ prefix-builder / M4+ audit recording do.
  //
  // See `.claude/design/compaction-v6-rolling.md` §4.6.
  // --------------------------------------------------------------------------

  /** Append-only compaction entries (data table) — wired in composition root. */
  compactionRepo?: CompactionRepository;
  /** Compaction job state (process table) — wired in composition root. */
  compactionJobRepo?: CompactionJobRepository;
  /** Durable per-toolCallId compacted-tool-part store (backs `createToolCompactor`) — wired in composition root. */
  toolCompactionRepo?: ToolCompactionRepository;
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
  addReminder?: (text: string) => void;
  resourceKeyOf?: (toolName: string, input: unknown) => string | null;
  systemTokens?: number;
  toolsTokens?: number;
  compactionRepo?: CompactionRepository;
  compactionJobRepo?: CompactionJobRepository;
  toolCompactionRepo?: ToolCompactionRepository;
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
    // 统一旋钮:COMPACTION_CONTEXT_WINDOW 设了就覆盖(测试 / lab),否则用配置值。
    contextWindow: getCompactionContextWindow(options.contextWindow),
    compactionModelId: options.compactionModelId,
    compactionFallbackModelId: options.compactionFallbackModelId,
    logger: options.logger,
    addReminder: options.addReminder,
    resourceKeyOf: options.resourceKeyOf,
    systemTokens: options.systemTokens,
    toolsTokens: options.toolsTokens,
    compactionRepo: options.compactionRepo,
    compactionJobRepo: options.compactionJobRepo,
    toolCompactionRepo: options.toolCompactionRepo,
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
// TurnInput —— buildTurnInput 输出
// ============================================================================

/**
 * prefix builder 输出:[system: decision context] + [R_{n-1} raw] + [R_n in-progress]。
 * 仅含 modelMessages,不再有 的 replacements / protectedStart / setupDecisions 概念。
 */
export interface TurnInput {
  modelMessages: ModelMessage[];
}

// ============================================================================
// Step Runner 输出
// ============================================================================

/**
 * step-runner 每步输出:压缩后的消息 + 稳定前缀边界。
 *
 * `stablePrefixEnd` 是稳定前缀最后一条的下标,调用方据此放 Anthropic cacheControl 断点。
 * 特殊值 `-1` = 无压缩前缀(prefix 由 buildTurnInput 一次产出,step-level 不贡献边界)。
 */
export interface CompactResult {
  messages: ModelMessage[];
  stablePrefixEnd: number;
}
