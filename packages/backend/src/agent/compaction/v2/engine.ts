/**
 * V2 (segmented) engine adapter — same `CompactionEngine` interface as rolling,
 * differing in exactly two places (the read and the write); the in-loop step
 * compactor is SHARED verbatim.
 *
 *   - `buildTurnInput`     → segmented read assembly (`./build-turn-input`)
 *   - `createStepCompactor`→ IDENTICAL to v1 — reuses `createStepRunner`
 *   - `finalizeTurn`       → enqueues the segmented compaction (`./turn-job`)
 *
 * Selected via `compactionEngine: "segmented"` (deps-injected; see `../engine.ts`).
 */

import type { CompactionEngine, StepCompactor, TurnEndContext } from "../engine";
import { createStepRunner } from "../step-runner";
import type { ToolCompactor } from "../tool-compactor";
import type { CompactionDeps } from "../types";
import { buildTurnInput } from "./build-turn-input";
import { runSegmentedCompactionJob } from "./turn-job";

export function createEngine(deps: CompactionDeps): CompactionEngine {
  const summarize = (assistantId: string) => runSegmentedCompactionJob({ taskId: deps.taskId, assistantId, deps });
  return {
    buildTurnInput: (messages) => buildTurnInput(messages, deps),

    // Identical to rolling: the in-loop runner is engine-agnostic (operates on
    // ModelMessage[] + the durable tool-compaction store).
    createStepCompactor: (toolCompactor: ToolCompactor): StepCompactor => {
      const runner = createStepRunner(deps, toolCompactor);
      return {
        apply: (messages) => runner.apply(messages),
      };
    },

    summarize,

    // turn 末: enqueue the segmented compaction job. Same queue/payload shape as rolling
    // so the inline (benchmark/desktop) path just runs the closure.
    // The payload carries `engine: "segmented"` so the BullMQ worker
    // (`processCompactionSummarize`) reconstructs this engine via `createCompactionEngine`
    // and calls `summarize` → `runSegmentedCompactionJob`, not the rolling one.
    // The inline path (benchmark / desktop) runs the closure below directly.
    finalizeTurn: async (ctx: TurnEndContext): Promise<void> => {
      // 无 compactionRepo(隔离路径:subagent / chat / benchmark)→ 无处可折,
      // runSegmentedCompactionJob 会直接抛。不入队。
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
          engine: "segmented",
        },
        () => summarize(ctx.assistantId),
        { jobId: `compaction:${deps.taskId}:${ctx.assistantId}` },
      );
    },
  };
}
