/**
 * Compaction 模块类型定义
 */

import type { LanguageModel, ModelMessage } from "ai";

import type { CompactionEngineKind, ModelRef, ZapvolUIMessage } from "@zapvol/common";

import type { ISandbox } from "../../infra/sandbox";
import type { Logger } from "../../logger";
import type { CompactionJobRepository } from "../../repositories/compaction-job-repository";
import type { CompactionRepository } from "../../repositories/compaction-repository";
import type { ToolCompactionRepository } from "../../repositories/tool-compaction-repository";
import { createSandboxToolDataStore, type ToolDataStore } from "./data-store";
import type { SnapshotRepository } from "./v3/snapshot-store";

/**
 * 压缩引擎种类 —— 已迁至 `@zapvol/common`(Task 类型需要它,common 不能依赖 backend)。
 * 此处保留 back-compat re-export,既有深层 import 仍可用。完整不变式注释见 common 定义。
 */
export type { CompactionEngineKind };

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
  /**
   * 任务所属用户 id —— 仅用于 ENABLE_BYOK_COMPACTION 开启时,worker / 进程重解析用户
   * provider key(`compactionModel.id` 的 provider 在用户金库里有 key 就走 BYOK)。
   * 不设(纯单测 / 不需要 BYOK)→ 压缩走 gateway。从不参与 secret 序列化。
   */
  userId?: string;
  /** 文件存储 */
  storage: CompactionStorage;
  /**
   * 工具 raw I/O 存储 —— tool-compactor 预压工具输出时写入,agent 通过 `read_file` 回取。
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
  /**
   * 压缩模型 + 其上下文窗口(choice A:tier 配死、platform 解析)。压缩模型 identity(`.id`)
   * 与窗口的单一来源 —— summarize 用它的窗口算 input 预算,而非主模型 `contextWindow`。
   */
  compactionModel: ModelRef;
  /** 压缩 LLM 的 fallback 模型 ID(裸 id,无解析窗口 —— 预算只看 primary 窗口) */
  compactionFallbackModelId?: string;
  /** Logger instance (injected by host, use noopLogger as default) */
  logger: Logger;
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
   * 让 `computeBudget` 用真实值算 W_eff,不再走 INSTRUCTIONS_TOKENS_DEFAULT (10K)。
   *
   * 未注入时(纯单测)`computeBudget` 回落到 INSTRUCTIONS_TOKENS_DEFAULT。
   */
  instructionsTokens?: number;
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
  // Compaction repos — optional; wired at the composition root. Absent on the
  // isolated paths (subagent / chat / benchmark / unit tests), which degrade to a
  // raw-only prefix.
  // --------------------------------------------------------------------------

  /** Append-only compaction entries (data table) — wired in composition root. */
  compactionRepo?: CompactionRepository;
  /** Compaction job state (process table) — wired in composition root. */
  compactionJobRepo?: CompactionJobRepository;
  /** Durable per-toolCallId compacted-tool-part store (backs `createToolCompactor`) — wired in composition root. */
  toolCompactionRepo?: ToolCompactionRepository;
  /**
   * Durable v3 snapshot store (backs `createSnapshotStore`) — wired in composition root. This is
   * what makes v3's restore work ACROSS turns: the engine is per-turn, but `store.load()` re-reads
   * this repo each turn (like v1 re-reads `compactionRepo`). Absent → in-memory (intra-turn only).
   */
  snapshotRepo?: SnapshotRepository;

  /** Which compaction engine to build (`createCompactionEngine`). Default `rolling`. */
  compactionEngine?: CompactionEngineKind;
}

/** Create CompactionDeps from sandbox + agent config */
export function createCompactionDeps(options: {
  taskId: string;
  userId?: string;
  sandbox: ISandbox;
  createModel: CompactionDeps["createModel"];
  contextWindow: number;
  compactionModel: ModelRef;
  compactionFallbackModelId?: string;
  logger: Logger;
  resourceKeyOf?: (toolName: string, input: unknown) => string | null;
  instructionsTokens?: number;
  toolsTokens?: number;
  compactionRepo?: CompactionRepository;
  compactionJobRepo?: CompactionJobRepository;
  toolCompactionRepo?: ToolCompactionRepository;
  snapshotRepo?: SnapshotRepository;
  compactionEngine?: CompactionEngineKind;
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
    userId: options.userId,
    storage,
    toolDataStore: createSandboxToolDataStore({ storage, taskId: options.taskId, logger: options.logger }),
    createModel: options.createModel,
    contextWindow: options.contextWindow,
    compactionModel: options.compactionModel,
    compactionFallbackModelId: options.compactionFallbackModelId,
    logger: options.logger,
    resourceKeyOf: options.resourceKeyOf,
    instructionsTokens: options.instructionsTokens,
    toolsTokens: options.toolsTokens,
    compactionRepo: options.compactionRepo,
    compactionJobRepo: options.compactionJobRepo,
    toolCompactionRepo: options.toolCompactionRepo,
    snapshotRepo: options.snapshotRepo,
    compactionEngine: options.compactionEngine,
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
 * prefix builder 输出:`[user: Task Context] + [raw 窗口] + [tail]`,仅含 modelMessages。
 */
export interface TurnInput {
  modelMessages: ModelMessage[];
}

// ============================================================================
// Step Runner 输出
// ============================================================================

/**
 * step-runner 每步输出:压缩后的消息。
 *
 * cache 断点不再由 step-runner 贡献下标 —— 调用方(agent-loop)统一在追加 reminder 前,
 * 把 block 级 cache 断点打在稳定尾块上(见 `markPrefixCacheBoundary`)。
 */
export interface CompactResult {
  messages: ModelMessage[];
}
