/**
 * finalizeTaskTurn — the shared "post-run" tail of ONE task agent turn.
 *
 * The inner ReAct loop (`runAgentLoop`) was already shared in `agent/`. This is
 * the orchestration that runs AFTER the stream finalizes, which used to be hand-
 * copied into every host (server `task-runner`, desktop `agent-handler`) and drifted
 * (a stale `finalizeTurnCompaction` name in desktop that never existed). Both hosts
 * now inject their own `taskService` / `jobQueue` / compaction impls and call this
 * one function — capability lives in core, only the injected implementations differ.
 *
 * What stays in the host (transport / platform-specific, NOT part of this tail):
 *   - turn-end event emission (server WS `task:event`, desktop IPC) — use the
 *     returned `lifecycle` / `roundUsage` to build it AFTER this call
 *   - credit consumption + search-resource indexing (server-only) — likewise after
 */

import type { LanguageModel } from "ai";

import type { AppMessage } from "@aibuddy/common";
import { INTERRUPTED_TOOL_ERROR_TEXT, terminatePendingToolParts } from "@aibuddy/common";
import type { Logger } from "@aibuddy/logger";
import { extractMemories, shouldExtractMemories, type MemoryService } from "@aibuddy/memory";

import type { CompactionDeps, CompactionRepos, StepUsageData, SubagentRecord } from "../../agent";
import { saveTurnAnchor } from "../../agent";
import type { JobQueue } from "../../infra/job-queue";
import type { TaskService } from "../task-service";

export interface FinalizeTaskTurnParams {
  taskId: string;
  /** Workspace owner — the id execution records / memory / credit are attributed to. */
  userId: string;
  /** The finalized assistant message for this turn (mutated in place on abort cleanup). */
  assistantMessage: AppMessage;
  /** Previous assistant message on a turn — lets `finalizeTurn` accumulate usage. */
  oldAssistantMessage?: AppMessage;
  /** True when the turn was aborted (user Stop or server shutdown). */
  isAborted: boolean;
  /** `"shutdown"` labels a rolling-deploy interruption as `interrupted` instead of `aborted`. */
  abortReason?: "user" | "shutdown";
  stepUsages: StepUsageData[];
  subagentExecs: SubagentRecord[];
  /** Full turn history — fed to background memory extraction. */
  messages: AppMessage[];
}

export interface FinalizeTaskTurnDeps {
  taskService: TaskService;
  jobQueue: JobQueue;
  /** Absent ⇒ memory extraction is skipped (feature not wired on this platform). */
  memoryService?: MemoryService;
  memoryExtractionModel?: {
    languageModel: LanguageModel;
    modelId: string;
    credentialSource: "platform" | "user";
  };
  /** Absent ⇒ turn-anchor persistence is skipped. */
  compactionDeps?: CompactionDeps;
  compactionRepos?: CompactionRepos;
  log?: Logger;
}

/** Mirrors `TaskService.finalizeTurn`'s outcome — the host builds its turn-end event from this. */
export type FinalizeTaskTurnResult = Awaited<ReturnType<TaskService["finalizeTurn"]>>;

/**
 * Persist + settle one task turn. Order is load-bearing:
 * 1. abort cleanup (orphan `input-available` tool parts → terminal, else the UI shimmers forever)
 * 2. `finalizeTurn` (message + usage + task metadata + terminal verdict)
 * 3. `saveTurnAnchor` (cross-turn real-usage anchor for next turn's preflight; background, never fatal)
 * 4. `saveExecutionRecords` (token usage + subagent executions)
 * 5. memory extraction (background, enqueued)
 *
 * Step 3 is gated on `compactionDeps`; step 5 requires memory service + its own model configuration.
 */
export async function finalizeTaskTurn(
  params: FinalizeTaskTurnParams,
  deps: FinalizeTaskTurnDeps,
): Promise<FinalizeTaskTurnResult> {
  const {
    taskId,
    userId,
    assistantMessage,
    oldAssistantMessage,
    isAborted,
    abortReason,
    stepUsages,
    subagentExecs,
    messages,
  } = params;
  const { taskService, jobQueue, memoryService, memoryExtractionModel, compactionDeps, compactionRepos, log } = deps;

  // 1. 优雅 abort 下在途工具停在 input-available 的孤儿 part —— 收尾成终态,否则前端永久 shimmer。
  if (isAborted && Array.isArray(assistantMessage.parts)) {
    assistantMessage.parts = terminatePendingToolParts(assistantMessage.parts, INTERRUPTED_TOOL_ERROR_TEXT);
  }

  // 2. 落库 + 累加用量 + 更新任务元数据 + 终态裁决。
  const result = await taskService.finalizeTurn(taskId, assistantMessage, isAborted, oldAssistantMessage, abortReason);

  // 3. turn 末压缩锚(后台):写跨 turn 真实用量锚,供下一轮 preflight。绝不写 task_message。失败仅记日志。
  if (compactionDeps) {
    await saveTurnAnchor({
      ctx: {
        assistantId: assistantMessage.id,
        finalUsage: stepUsages.at(-1)?.usage,
      },
      deps: compactionDeps,
      repos: compactionRepos,
    }).catch((err: unknown) => log?.error("compaction.finalize_turn_failed", { taskId, err }));
  }

  // 4. 执行记录(token 用量 + subagent 执行)。
  await taskService.saveExecutionRecords(taskId, userId, assistantMessage.id, stepUsages, subagentExecs);

  // 5. 记忆抽取(后台入队)。先过廉价门控:琐碎轮次(查天气/查资料/无个人信息的编码任务)
  //    根本不入队,不再"每轮都抽"。门控放行后才由抽取模型做最终判断。
  if (memoryService && memoryExtractionModel && shouldExtractMemories(messages)) {
    jobQueue.enqueue(
      "memory.extraction",
      {
        taskId,
        userId,
        assistantMessageId: assistantMessage.id,
        modelId: memoryExtractionModel.modelId,
        credentialSource: memoryExtractionModel.credentialSource,
      },
      () =>
        extractMemories({
          messages,
          memoryService,
          model: memoryExtractionModel.languageModel,
          log,
        }),
      { jobId: `memory:${taskId}:${assistantMessage.id}` },
    );
  }

  return result;
}
