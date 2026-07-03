/**
 * `turn` 引擎适配 —— 把 `buildTurnInput` / `createStepRunner` /
 * `runCompactionJob` 包成统一的 `CompactionEngine` 接口(tool 预压钩子已移出,见 `createOnToolExecutionEnd`)。
 *
 * 命名:`CompactionEngineKind` 字面量是 **`turn`**(摘要最小单元=turn);目录名 `v1/` 是历史代号,
 * 其摘要**机制**是 rolling summary(`RollingSummary` / `ROLLING_SYSTEM_PROMPT` 等仍叫 rolling ——
 * 那是累计滚动摘要这门技术的名字,与引擎种类不是一回事)。
 */

import type { CompactionEngine, StepCompactor, TurnEndContext } from "../engine";
import { createStepRunner } from "../step-runner";
import type { ToolCompactor } from "../tool-compactor";
import type { CompactionDeps } from "../types";
import { buildTurnInput } from "./build-turn-input";
import { runCompactionJob } from "./turn-job";

export function createEngine(deps: CompactionDeps): CompactionEngine {
  const summarize = (assistantId: string) => runCompactionJob({ taskId: deps.taskId, assistantId, deps });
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
    summarize,
    // turn 末:enqueue background rolling summarization job。
    //   - BullMQ(server):序列化 payload,worker 进程从 payload 重建依赖跑
    //     `processCompactionSummarize`;`execute` 闭包被忽略。
    //   - inline(desktop/dev):忽略 payload,直接跑闭包(闭包持有 live deps)。
    //     ordering 检查的 DeferredSummarizeError 由 inline 队列吞掉(单进程天然有序)。
    // enqueue 同步 fire-and-forget,从不 reject。`jobId` 在 inline 实现里被忽略,故两端统一传。
    finalizeTurn: async (ctx: TurnEndContext): Promise<void> => {
      // 无 compactionRepo(隔离路径:subagent / chat / benchmark)→ 无处可折,
      // runCompactionJob 会直接抛。不入队。
      if (!deps.compactionRepo) return;
      ctx.jobQueue.enqueue(
        "compaction.summarize",
        {
          taskId: deps.taskId,
          ...(deps.userId ? { userId: deps.userId } : {}),
          assistantId: ctx.assistantId,
          modelId: ctx.modelId,
          contextWindow: deps.contextWindow,
          compactionModel: deps.compactionModel,
          ...(deps.compactionFallbackModelId ? { compactionFallbackModelId: deps.compactionFallbackModelId } : {}),
          engine: "turn",
        },
        () => summarize(ctx.assistantId),
        { jobId: `compaction:${deps.taskId}:${ctx.assistantId}` },
      );
    },
  };
}
