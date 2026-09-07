/** Compaction 引擎的外部依赖与工具集成契约。 */

import type { LanguageModel } from "ai";
import type { z } from "zod";

import type { ISandbox } from "@aibuddy/sandbox";

import type { SnapshotRepository, ToolCompactionRepository } from "./compaction-repository";

// 工具集成

/** `drop` 明确丢弃且不可回取；`skip` 保留原 part，交给 summary floor 处理。 */
export interface ToolCompactedResult {
  kind: "trim" | "llm" | "drop" | "skip";
  input?: Record<string, unknown>;
  output?: Record<string, unknown>;
}

/** 结构化压缩原语；返回 `null` 表示使用确定性 fallback。 */
export type ToolCompactLlm = <T>(params: {
  schema: z.ZodType<T>;
  instructions: string;
  prompt: string;
}) => Promise<T | null>;

export interface ToolCompactParams<TInput = Record<string, unknown>, TOutput = Record<string, unknown>> {
  toolName: string;
  input: TInput;
  output: TOutput;
  llm: ToolCompactLlm;
}

export interface ToolNormalizeParams<TInput = Record<string, unknown>, TOutput = Record<string, unknown>> {
  toolName: string;
  input: TInput;
  output: TOutput;
}

export type ToolCompactFn = (p: ToolCompactParams) => Promise<ToolCompactedResult> | ToolCompactedResult;

export type ToolNormalizeFn = (p: ToolNormalizeParams) => string | null;

export interface ToolHookProvider {
  getCompactors(): Record<string, ToolCompactFn>;
  getNormalizers(): Record<string, ToolNormalizeFn>;
}

// 引擎依赖

export interface CompactionStorage {
  write(path: string, content: string): Promise<void>;
}

export interface CompactionDeps {
  taskId: string;
  storage: CompactionStorage;
  compactionModel: LanguageModel;
  contextWindow: number;
  /** 由 composition root 注入的工具 compact/normalize hooks。 */
  toolHooks: ToolHookProvider;
}

/** 可选持久仓；隔离执行路径省略时退化为内存状态。 */
export interface CompactionRepos {
  toolCompactionRepo?: ToolCompactionRepository;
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
