import type {
  LanguageModel,
  PrepareStepFunction,
  StreamTextResult,
  ToolLoopAgentOnStepFinishCallback,
  ToolSet,
} from "ai";

import { AgentStateKey, DataPartEvent } from "@zapvol/common";

import type { Logger } from "../logger";
import { createStepCompactor, createToolPrecompactHook, prepareInitialMessages } from "./compaction";
import type { CompactionDeps } from "./compaction";
import type { ZapvolContext } from "./context";
import { createAgent } from "./create-agent";
import { applyCacheControl, createModel } from "./model";
import {
  EMPTY_COMPACTION_CHECKPOINT,
  type AgentRoundParams,
  type CompactionCheckpoint,
  type StepUsageData,
} from "./types";

/** Default timeout values — used when business layer doesn't specify */
const DEFAULT_CHUNK_TIMEOUT_MS = 120_000;
const DEFAULT_STEP_TIMEOUT_MS = 300_000;

type StepCompactor = ReturnType<typeof createStepCompactor>;

/**
 * Assemble the per-round CompactionDeps bundle from runAgentRound's params + context.
 *
 * Distinct from `compaction/types.ts`'s `createCompactionDeps`: that helper covers the
 * minimal shape (no storage override, no fallback model, no token-getter), so it
 * doesn't fit agent-round's needs. Kept private here to avoid widening the public
 * API surface for a single caller.
 *
 * The `getLastStepTotalTokens` closure reads `context.lastStepTotalTokens` lazily —
 * `onStepFinish` overwrites that field every step, so each `compact()` call sees
 * the latest value without compaction holding a `ZapvolContext` reference.
 */
function buildCompactionDeps(params: AgentRoundParams, context: ZapvolContext): CompactionDeps {
  return {
    taskId: context.taskId,
    storage: params.compactionStorage ?? {
      async read(path: string) {
        try {
          return (await context.sandbox.readFile({ path })).content;
        } catch {
          return null;
        }
      },
      async write(path: string, content: string) {
        await context.sandbox.writeFile({ path, content, createDirs: true });
      },
    },
    createModel: (modelId: string) => createModel(modelId, params.providerKey),
    contextWindow: params.contextWindow,
    compactionModelId: params.compactionModelId,
    compactionFallbackModelId: params.compactionFallbackModelId,
    logger: params.logger,
    getLastStepTotalTokens: () => context.lastStepTotalTokens,
  };
}

/**
 * Build the prepareStep callback for `agent.stream`.
 *
 * Pipeline: compact (Ct/Cs/Cr) → place cache breakpoints on the stable compacted
 * prefix → append reminders AFTER cache control (transient, must stay outside
 * breakpoints) → flag `toolChoice: "required"` if pending todos → narrow MCP
 * tool surface via `activeTools`.
 *
 * `compactedPrefixEnd` from the compactor is the byte-identical mid-prefix
 * boundary — replaces the arbitrary length/2 `applyCacheControl` would otherwise
 * pick.
 */
function createPrepareStep(stepCompactor: StepCompactor, log: Logger, taskId: string): PrepareStepFunction<ToolSet> {
  return async ({ messages: stepMessages, steps, model, experimental_context }) => {
    const ctx = experimental_context as ZapvolContext;

    const { messages: compacted, compactedPrefixEnd } = await stepCompactor.apply(stepMessages);

    const preparedMessages = applyCacheControl(compacted, model as LanguageModel, {
      extraBreakpointAt: compactedPrefixEnd,
      logger: log,
      logContext: { taskId, step: steps.length },
    });

    if (ctx.reminders.length > 0) {
      preparedMessages.push({
        role: "user",
        content: `[system directive — not user input, continue current task]\n${ctx.getRemindersText()}`,
      });
    }

    const hasPendingTodos = ctx.todos?.some((t) => t.status !== "done") ?? false;
    const pool = ctx.toolDiscovery;
    const activeTools = pool?.active ? pool.getActiveToolNames() : undefined;

    return {
      messages: preparedMessages,
      ...(hasPendingTodos && { toolChoice: "required" }),
      ...(activeTools && { activeTools }),
    };
  };
}

/**
 * Build the onStepFinish callback for `agent.stream`.
 *
 * Two side effects per step:
 * 1. Push StepUsageData onto `stepUsages` (returned to caller for billing/telemetry).
 * 2. Overwrite `context.lastStepTotalTokens` so the next prepareStep's compact()
 *    reads the latest measured size. `totalTokens = inputTokens + outputTokens`
 *    is the closest available proxy for "next-step prompt size" — only missing
 *    the trailing tool-results segment. Skips overwrite when the provider didn't
 *    report `totalTokens` (preserve the prior valid value rather than zeroing).
 *
 * `stepCounter` lives inside the closure — runAgentRound never reads it externally.
 */
function createOnStepFinish(
  context: ZapvolContext,
  stepUsages: StepUsageData[],
  log: Logger,
): ToolLoopAgentOnStepFinishCallback<ToolSet> {
  let stepCounter = 0;
  return (step) => {
    if (step.usage) {
      stepUsages.push({
        stepIndex: stepCounter,
        usage: step.usage,
        finishReason: step.finishReason || "unknown",
      });
      if (typeof step.usage.totalTokens === "number") {
        context.lastStepTotalTokens = step.usage.totalTokens;
      }
      // AI SDK 6 normalizes Anthropic's cache_creation/cache_read fields into
      // inputTokenDetails. Ratio guards against divide-by-zero on providers
      // that don't report the details block.
      const inputDetails = step.usage.inputTokenDetails;
      const cacheRead = inputDetails?.cacheReadTokens ?? 0;
      const cacheWrite = inputDetails?.cacheWriteTokens ?? 0;
      const noCache = inputDetails?.noCacheTokens ?? 0;
      const inputTotal = cacheRead + cacheWrite + noCache;
      const cacheHitRatio = inputTotal > 0 ? cacheRead / inputTotal : undefined;
      log.debug("stream.step_finished", {
        taskId: context.taskId,
        step: stepCounter,
        finishReason: step.finishReason,
        inputTokens: step.usage.inputTokens,
        outputTokens: step.usage.outputTokens,
        totalTokens: step.usage.totalTokens,
        cacheReadTokens: cacheRead,
        cacheWriteTokens: cacheWrite,
        noCacheTokens: noCache,
        cacheHitRatio,
      });
    }
    stepCounter++;
  };
}

/**
 * Module-level factory that returns a `captureCheckpoint` closure
 * capturing ONLY the parameters passed in.
 *
 * Why module-level: if the closure were defined inline inside `runAgentRound`,
 * its lexical scope would pin every local in that function — `agentStream`
 * (heavy StreamTextResult + buffers), `messages`, `compactionMap`, `params`,
 * `agent`, etc. — for as long as any caller holds a reference to the closure.
 * Defining the closure at module scope guarantees the only reachable bindings
 * are the listed parameters; the heavy stream/params objects can be GC'd
 * the moment the orchestrator drops its `runResult` reference.
 *
 * Cross-round accumulation — why pass `priorCheckpoint`:
 *   `stepCompactor.compactedToolIds` / `compactedStageIds` reflect ONLY Rn's
 *   runtime compressions (state starts empty each round). If we wrote just those
 *   to the checkpoint, Rn-1's ids would be lost, and Rn+1's `restoreRoundCompactions`
 *   would fail to replay those tools/stages for any round that's still raw —
 *   they'd appear uncompacted to the LLM despite the cache still having the data.
 *
 *   Fix: union Rn's runtime ids with the prior checkpoint's ids. Analog to
 *   `compactedRounds.summarized = setupCompactedRounds.summarized + runtime`
 *   — cumulative semantics across rounds.
 *
 * Error-path consistency:
 *   The returned closure is a *snapshot at call time*, not a live binding to
 *   stepCompactor's mutable state. AI SDK 6's `createUIMessageStream` fires
 *   `onFinish` for ALL terminal states (success, abort, error including
 *   `ContextLengthError` from prepareStep) — so `finalizeExecution` always
 *   runs, calls this closure, and persists whatever compaction work the round
 *   accomplished before the failure. If `runAgentRound` itself throws before
 *   the closure is set, finalizeRound receives `undefined` for compaction
 *   params and `task-service.ts` skips the metadata update (`if (lastStepTotalTokens)`
 *   guard) — DB stays at last successful round's checkpoint. No corrupted
 *   intermediate state ever reaches DB.
 */
/** @internal Exposed for unit tests; not part of the module's public API. */
export function createCheckpointCapture(
  setupCompactedRounds: { summarized: number; dropped: number },
  stepCompactor: StepCompactor,
  priorCheckpoint: CompactionCheckpoint,
): () => CompactionCheckpoint {
  // Freeze prior id lists once so the closure captures constants, not live refs.
  const priorToolIds = priorCheckpoint.compactedToolIds;
  const priorStageIds = priorCheckpoint.compactedStageIds;
  return () => ({
    compactedRounds: {
      summarized: setupCompactedRounds.summarized + stepCompactor.roundCompactedCount,
      dropped: setupCompactedRounds.dropped,
    },
    // Union with prior checkpoint; Set dedup handles (rare) id collisions.
    compactedToolIds: [...new Set([...priorToolIds, ...stepCompactor.compactedToolIds])],
    compactedStageIds: [...new Set([...priorStageIds, ...stepCompactor.compactedStageIds])],
  });
}

/**
 * Result of runAgentRound — consumed by both task orchestrator (SSE) and chat service (WS).
 *
 * Two distinct concerns:
 * - `agentStream` / `stepUsages`: streaming output, consumed during the active stream
 * - `captureCheckpoint()`: snapshot of three-layer compaction indices, called
 *   AFTER the stream fully drains (e.g. in onFinish). Returns a plain object so callers
 *   can release the runResult reference and let the underlying StreamTextResult +
 *   stepCompactor be GC'd.
 */
export interface AgentRoundResult {
  agentStream: StreamTextResult<ToolSet, never>;
  stepUsages: StepUsageData[];
  /**
   * Snapshot the compaction state into a plain object.
   *
   * MUST be called AFTER the stream fully drains. The three indices describe Rn's
   * final compressed state and must be persisted together with lastStepTotalTokens by
   * finalizeRound. Next round's prepareInitialMessages uses them to eagerly restore
   * per-round so the initial state matches ZapvolContext.lastStepTotalTokens.
   */
  captureCheckpoint(): CompactionCheckpoint;
}

/**
 * Run one round of the agent: prepare messages (three-layer compaction restore),
 * build the ToolLoopAgent, execute it, and return the stream + checkpoint snapshot.
 *
 * One call = one round. The ToolLoopAgent's internal step loop runs inside
 * `agent.stream(...)`; the caller re-invokes this function for the next round
 * with the captured CompactionCheckpoint.
 *
 * Flow:
 * 1. prepareInitialMessages — 三层压缩决策 + 跨轮次前置还原一次性完成
 * 2. createStepCompactor — 构建运行时压缩器
 * 3. createAgent — 构建 ToolLoopAgent（model + tools + prepareStep）
 * 4. agent.stream — 运行，prepareStep 每步做工具截断 + LLM 摘要
 */
export async function runAgentRound(params: AgentRoundParams): Promise<AgentRoundResult> {
  const { context, messages, abortSignal } = params;
  const compactionMap = params.compactionMap ?? new Map();
  const checkpoint = params.checkpoint ?? EMPTY_COMPACTION_CHECKPOINT;
  const log = params.logger.child({ module: "agent-round" });

  // 轮次起点：把 checkpoint 里"上一轮末的上下文 tokens"播进 ctx。
  // onStepFinish 会在每步后覆盖写这个字段，prepareStep 的 compact() 通过
  // compactionDeps.getLastStepTotalTokens 读到的永远是最新值。
  context.lastStepTotalTokens = checkpoint.lastStepTotalTokens;

  const compactionDeps = buildCompactionDeps(params, context);

  context.writeTransient(DataPartEvent.AGENT_STATE, { text: AgentStateKey.AGENT_BUILDING, type: "progress" });

  // 1. 消息还原（三层前置压缩 + 还原一体化）：
  //    - round 层：按 checkpoint.compactedRounds 决定 raw/summary/dropped
  //    - tool / stage 层：buildResult 的 raw case 内部调用 restorePriorCompactionsUI
  //                       按 checkpoint.compactedToolIds / compactedStageIds 套缓存
  //    输出的 initialModelMessages 状态 ≡ Rn 末 LLM 看到的状态，
  //    crCandidates 的 startUI/lengthUI 基于还原后 UIMessage 布局，位置天然正确
  const { initialModelMessages, summarizedRoundCount, crCandidates, setupCompactedRounds } =
    await prepareInitialMessages(messages, compactionMap, compactionDeps, checkpoint);

  log.info("stream.messages_prepared", {
    taskId: context.taskId,
    inputMessages: messages.length,
    modelMessages: initialModelMessages.length,
    summarizedRoundCount,
    crCandidates: crCandidates.length,
    setupCompactedRounds,
    checkpoint,
  });

  // 2. 创建 step compactor（运行时动态压缩，crCandidates 供 Cr 反应式激活）
  //    checkpoint.lastStepTotalTokens 不再传入 —— 已在本函数开头 seed 到 context.lastStepTotalTokens，
  //    compact() 通过 getLastStepTotalTokens 读取这同一份。
  const stepCompactor = createStepCompactor(compactionDeps, summarizedRoundCount, crCandidates);

  // 3. 构建 agent
  const agent = await createAgent({
    ...params,
    type: "zapvol",
    logger: log,
    prepareStep: createPrepareStep(stepCompactor, log, context.taskId),
  });

  context.writeTransient(DataPartEvent.AGENT_STATE, { text: AgentStateKey.AGENT_RUNNING, type: "progress" });

  const stepUsages: StepUsageData[] = [];

  // 4. 运行 agent（initialModelMessages 已是 Rn 末状态 ≡ 继承 + 新 tail）
  const agentStream = await agent.stream({
    messages: initialModelMessages,
    abortSignal,
    // 预压缩钩子：工具调用完成时若 { input, output } token 超阈值，立即用便宜模型
    // 压缩 + 缓存，下一步 prepareStep 的 compactTools 直接命中缓存，不占主模型关键路径。
    experimental_onToolCallFinish: createToolPrecompactHook(compactionDeps),
    onStepFinish: createOnStepFinish(context, stepUsages, log),
    timeout: {
      chunkMs: params.timeout?.chunkMs ?? DEFAULT_CHUNK_TIMEOUT_MS,
      stepMs: params.timeout?.stepMs ?? DEFAULT_STEP_TIMEOUT_MS,
    },
  });

  return {
    agentStream,
    stepUsages,
    // Built via module-level factory so the closure can't pin runAgentRound's locals.
    captureCheckpoint: createCheckpointCapture(setupCompactedRounds, stepCompactor, checkpoint),
  };
}
