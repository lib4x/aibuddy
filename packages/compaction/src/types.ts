/** Compaction dependency contracts. */

import type { LanguageModel } from "ai";

import type { ISandbox } from "@aibuddy/sandbox";

import type { SnapshotRepository, ToolCompactionRepository } from "./compaction-repository";
import type { ToolHookProvider } from "./tool-hooks";

export interface CompactionStorage {
  write(path: string, content: string): Promise<void>;
}

export interface CompactionDeps {
  taskId: string;
  storage: CompactionStorage;
  compactionModel: LanguageModel;
  contextWindow: number;
  /**
   * 工具压缩 / HITL 归一化钩子来源 —— compaction 依赖这个**接口**而非具体 `toolRegistry`,由组合根
   * (`buildCompactionDeps`)注入。这样 compaction 不再 import tools,解开 tools ⇄ compaction 的环。
   */
  toolHooks: ToolHookProvider;
}

/** Optional durable stores; omitted by isolated in-memory execution paths. */
export interface CompactionRepos {
  toolCompactionRepo?: ToolCompactionRepository;
  /**
   * Durable snapshot store(支撑 `createSnapshotStore`)—— 让 replay 能跨 turn 生效:
   * `store.load()` 每轮重读它。缺省 → 内存(仅 intra-turn)。
   */
  snapshotRepo?: SnapshotRepository;
}

export function createCompactionDeps(options: {
  taskId: string;
  sandbox: ISandbox;
  compactionModel: LanguageModel;
  contextWindow: number;
  toolHooks: ToolHookProvider;
}): CompactionDeps {
  const storage: CompactionStorage = {
    async write(path: string, content: string) {
      await options.sandbox.writeFile({ path, content, createDirs: true });
    },
  };
  return {
    taskId: options.taskId,
    storage,
    compactionModel: options.compactionModel,
    contextWindow: options.contextWindow,
    toolHooks: options.toolHooks,
  };
}
