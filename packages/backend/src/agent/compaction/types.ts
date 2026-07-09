/**
 * Compaction 模块类型定义
 */

import type { LanguageModel } from "ai";

import type { CompactionEngineKind, ModelRef, AppUIMessage } from "@zapvol/common";

import type { ISandbox } from "../../infra/sandbox";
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
  /** 任务所属用户 id —— 恒为归属;盖进 summarize job payload,worker 仅在 BYOK 时用它从金库重解析 key。 */
  userId?: string;
  /**
   * BYOK 信号 —— 是否让 summarize worker 从金库重解析用户 provider key(秘密不进 payload)。与 `userId`
   * 解耦:userId 恒为归属,此布尔单独表达"本轮是否 BYOK"。false / 缺省 → 压缩走 gateway。
   */
  useUserKey?: boolean;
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
  /**
   * 压缩 LLM 的 fallback 模型 ID(裸 id,无解析窗口 —— 预算只看 primary 窗口)。summarizer 用它组
   * primary→fallback 模型链做容灾。
   *
   * 现状:**能力已实现且有测试,但无生产 producer 填它**(buildCompactionDeps 不传、payload 不带),
   * 故生产环境恒 undefined、fallback 链从不触发。要启用:从 tier config 解析并经
   * RuntimeConfig → buildCompactionDeps → 这里 wire 上。保留而非删除,因为它是刻意设计的容灾接口 + 测试锚点。
   */
  compactionFallbackModelId?: string;
  /** 构造哪种 compaction 引擎（`createCompactionEngine`）。默认 `turn`。 */
  compactionEngine?: CompactionEngineKind;
}

/**
 * Compaction repositories —— 在 ENGINE 层注入,不烘进 `CompactionDeps`。
 * `createCompactionDeps` 产出引擎无关的核心(storage / model / logger / config);repos 传给
 * `createCompactionEngine(core, repos)`,由它只把每个引擎会读的 repos 路由过去
 * (v1 → rolling repos、v3 → snapshotRepo)。
 *
 * 全部可选:隔离路径(subagent / chat / benchmark / 单测)一个都不注入,优雅降级
 * (v1 → 仅 raw prefix、v3 → 内存 snapshot store)。
 */
export interface CompactionRepos {
  /** Append-only compaction entries(data 表)—— rolling(v1)引擎。 */
  compactionRepo?: CompactionRepository;
  /** Compaction job 状态(process 表)—— rolling(v1)引擎。 */
  compactionJobRepo?: CompactionJobRepository;
  /** 按 toolCallId 的 durable compacted-tool-part store(支撑 `createToolCompactor`)—— rolling(v1)。 */
  toolCompactionRepo?: ToolCompactionRepository;
  /**
   * Durable v3 snapshot store(支撑 `createSnapshotStore`)—— 让 v3 的 replay 能跨 turn 生效:
   * `store.load()` 每轮重读它。缺省 → 内存(仅 intra-turn)。
   */
  snapshotRepo?: SnapshotRepository;
}

/** Create CompactionDeps from sandbox + agent config */
export function createCompactionDeps(options: {
  taskId: string;
  userId?: string;
  useUserKey?: boolean;
  sandbox: ISandbox;
  createModel: CompactionDeps["createModel"];
  contextWindow: number;
  compactionModel: ModelRef;
  compactionFallbackModelId?: string;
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
    useUserKey: options.useUserKey,
    storage,
    toolDataStore: createSandboxToolDataStore({ storage, taskId: options.taskId }),
    createModel: options.createModel,
    contextWindow: options.contextWindow,
    compactionModel: options.compactionModel,
    compactionFallbackModelId: options.compactionFallbackModelId,
    compactionEngine: options.compactionEngine,
  };
}

// ============================================================================
// 对话轮次
// ============================================================================

/** 一轮对话:user + assistant pair(一来一回的原语)。meta 永远不进 turn。 */
export interface Turn {
  user: Extract<AppUIMessage, { role: "user" }>;
  assistant: Extract<AppUIMessage, { role: "assistant" }>;
}
