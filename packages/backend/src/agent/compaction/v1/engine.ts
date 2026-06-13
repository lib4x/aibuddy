/**
 * Rolling 引擎适配 —— 把 `buildTurnInput` / `createStepRunner` /
 * `runCompactionJob` 包成统一的 `CompactionEngine` 接口(tool 预压钩子已移出,见 `createOnToolCallFinish`)。
 * (目录名 `v1/` 为历史遗留;内容是 V6 rolling。)
 */

import type { CompactionEngine, StepCompactor, TurnEndContext } from "../engine";
import type { ToolCompactor } from "../tool-compactor";
import type { CompactionDeps } from "../types";
import { buildTurnInput } from "./build-turn-input";
import { createStepRunner } from "./runner";
import { runCompactionJob } from "./turn-job";

export function createEngine(deps: CompactionDeps): CompactionEngine {
  return {
    buildTurnInput: (messages) => buildTurnInput(messages, deps),
    createStepCompactor: (toolCompactor: ToolCompactor): StepCompactor => {
      // runner reads the durable store via the agent-loop-provided toolCompactor (the
      // same instance the precompact hook writes to). State is durable → no in-flight snapshot.
      const runner = createStepRunner(deps, toolCompactor);
      return {
        apply: (messages) => runner.apply(messages),
      };
    },
    // turn 末:enqueue background rolling fold job。
    //   - BullMQ(server):序列化 payload,worker 进程从 payload 重建依赖跑
    //     `processCompactionFold`;`execute` 闭包被忽略。
    //   - inline(desktop/dev):忽略 payload,直接跑闭包(闭包持有 live deps)。
    //     ordering 检查的 DeferredFoldError 由 inline 队列吞掉(单进程天然有序)。
    // enqueue 同步 fire-and-forget,从不 reject。`jobId` 在 inline 实现里被忽略,故两端统一传。
    finalizeTurn: async (ctx: TurnEndContext): Promise<void> => {
      ctx.jobQueue.enqueue(
        "compaction.fold",
        {
          taskId: deps.taskId,
          assistantId: ctx.assistantId,
          modelId: ctx.modelId,
          contextWindow: deps.contextWindow,
          compactionModelId: deps.compactionModelId,
          ...(deps.compactionFallbackModelId ? { compactionFallbackModelId: deps.compactionFallbackModelId } : {}),
        },
        () => runCompactionJob({ taskId: deps.taskId, assistantId: ctx.assistantId, deps }),
        { jobId: `compaction:${deps.taskId}:${ctx.assistantId}` },
      );
    },
  };
}
