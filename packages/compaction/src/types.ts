/**
 * 【契约 contract】Compaction 模块类型定义(CompactionDeps / CompactionRepos —— 引擎注入契约)
 */

import type { ModelRef } from "@aibuddy/common";

import type { ISandbox } from "@aibuddy/sandbox";
import type { SnapshotRepository, ToolCompactionRepository } from "./compaction-repository";
import type { CompactionModelFactory } from "@aibuddy/ai";
import type { ToolHookProvider } from "./tool-hooks";

// ============================================================================
// 依赖注入
// ============================================================================

/** 文件存储接口（沙箱 / 本地文件系统 / mock）—— compaction 只**写** offload;读回由 view_tool_call 直接走 sandbox。 */
export interface CompactionStorage {
  write(path: string, content: string): Promise<void>;
}

/** Compaction 模块的外部依赖，由应用层注入 */
export interface CompactionDeps {
  /** 任务 ID（落盘路径前缀） */
  taskId: string;
  /**
   * BYOK 信号 —— 是否让 fold worker 从金库重解析用户 provider key(秘密不进 payload)。
   * false / 缺省 → 压缩走 gateway。归属用的 userId 由 orchestrator 自持,不经压缩 deps 透传。
   */
  useUserKey?: boolean;
  /** 文件存储 —— compaction 把 offload 的裸 I/O 写到这里(路径见 `agent/tool-offload-path`)。 */
  storage: CompactionStorage;
  /** 创建语言模型实例 */
  createModel: CompactionModelFactory;
  /** 主模型的上下文窗口大小（token 数） */
  contextWindow: number;
  /**
   * 压缩模型 + 其上下文窗口(choice A:tier 配死、platform 解析)。压缩模型 identity(`.id`)
   * 与窗口的单一来源 —— fold 用它的窗口算 input 预算,而非主模型 `contextWindow`。
   */
  compactionModel: ModelRef;
  /**
   * 工具压缩 / HITL 归一化钩子来源 —— compaction 依赖这个**接口**而非具体 `toolRegistry`,由组合根
   * (`buildCompactionDeps`)注入。这样 compaction 不再 import tools,解开 tools ⇄ compaction 的环。
   */
  toolHooks: ToolHookProvider;
}

/**
 * Compaction repositories —— 在 ENGINE 层注入,不烘进 `CompactionDeps`。
 * `createCompactionDeps` 产出引擎无关的核心(storage / model / logger / config);repos 传给
 * `createCompactionEngine(core, prompt, assistantId, repos?)`(可选,末位,隔离路径省略走内存降级)。
 *
 * 全部可选:隔离路径(subagent / chat / benchmark / 单测)一个都不注入,优雅降级到内存 snapshot store。
 */
export interface CompactionRepos {
  /** 按 toolCallId 的 durable compacted-tool-part store(支撑 `createToolCompactor`)。 */
  toolCompactionRepo?: ToolCompactionRepository;
  /**
   * Durable snapshot store(支撑 `createSnapshotStore`)—— 让 replay 能跨 turn 生效:
   * `store.load()` 每轮重读它。缺省 → 内存(仅 intra-turn)。
   */
  snapshotRepo?: SnapshotRepository;
}

/** Create CompactionDeps from sandbox + agent config */
export function createCompactionDeps(options: {
  taskId: string;
  useUserKey?: boolean;
  sandbox: ISandbox;
  createModel: CompactionModelFactory;
  contextWindow: number;
  compactionModel: ModelRef;
  /** Tool-hook provider, injected by the composition root (kept out of compaction's own imports). */
  toolHooks: ToolHookProvider;
}): CompactionDeps {
  const storage: CompactionStorage = {
    async write(path: string, content: string) {
      await options.sandbox.writeFile({ path, content, createDirs: true });
    },
  };
  return {
    taskId: options.taskId,
    useUserKey: options.useUserKey,
    storage,
    createModel: options.createModel,
    contextWindow: options.contextWindow,
    compactionModel: options.compactionModel,
    toolHooks: options.toolHooks,
  };
}
