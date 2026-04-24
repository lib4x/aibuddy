import type { LanguageModel, StreamTextResult, ToolSet } from "ai";

import { AgentStateKey, DataPartEvent } from "@zapvol/common";

import { createPrecompactHook, createStepCompactor, restoreMessages } from "./compaction";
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
 * Module-level factory that returns a `captureCompactionCheckpoint` closure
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
 *   `compactedRounds.summarized = planCompactedRounds.summarized + runtime`
 *   — cumulative semantics across rounds.
 */
/** @internal Exposed for unit tests; not part of the module's public API. */
export function buildCheckpointCapture(
  planCompactedRounds: { summarized: number; dropped: number },
  stepCompactor: StepCompactor,
  priorCheckpoint: CompactionCheckpoint,
): () => CompactionCheckpoint {
  // Freeze prior id lists once so the closure captures constants, not live refs.
  const priorToolIds = priorCheckpoint.compactedToolIds;
  const priorStageIds = priorCheckpoint.compactedStageIds;
  return () => ({
    compactedRounds: {
      summarized: planCompactedRounds.summarized + stepCompactor.roundCompactedCount,
      dropped: planCompactedRounds.dropped,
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
 * - `captureCompactionCheckpoint()`: snapshot of three-layer compaction indices, called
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
   * final compressed state and must be persisted together with contextTokens by
   * finalizeRound. Next round's restoreMessages uses them to eagerly restore
   * per-round so the initial state matches ZapvolContext.contextTokens.
   */
  captureCompactionCheckpoint(): CompactionCheckpoint;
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
 * 1. restoreMessages — 三层压缩决策 + 跨轮次前置还原一次性完成
 *    round 层按 priorCompactedRounds 决策；raw round 内部调用 restoreRoundCompactions
 *    做 tool/stage 层还原 → 输出状态 ≡ Rn 末 LLM 看到的状态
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
  // compactionDeps.getContextTokens 读到的永远是最新值。
  context.contextTokens = checkpoint.contextTokens;

  // Build internal compaction deps from flat params + context
  const compactionDeps: CompactionDeps = {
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
    // 闭包读 ctx —— compaction 模块不直接持有 ZapvolContext，保持单向依赖
    getContextTokens: () => context.contextTokens,
  };

  context.writeTransient(DataPartEvent.AGENT_STATE, { text: AgentStateKey.AGENT_BUILDING, type: "progress" });

  // 1. 消息还原（三层前置压缩 + 还原一体化）：
  //    - round 层：按 checkpoint.compactedRounds 决定 raw/summary/dropped
  //    - tool / stage 层：buildResult 的 raw case 内部调用 restoreRoundCompactions
  //                       按 checkpoint.compactedToolIds / compactedStageIds 套缓存
  //    输出的 initialModelMessages 状态 ≡ Rn 末 LLM 看到的状态，
  //    roundFallbacks 的 start/length 基于还原后布局，位置天然正确
  const { initialModelMessages, summarizedRoundCount, roundFallbacks, planCompactedRounds } = await restoreMessages(
    messages,
    compactionMap,
    compactionDeps,
    checkpoint,
  );

  log.info("stream.messages_prepared", {
    taskId: context.taskId,
    inputMessages: messages.length,
    modelMessages: initialModelMessages.length,
    summarizedRoundCount,
    roundFallbacks: roundFallbacks.length,
    planCompactedRounds,
    checkpoint,
  });

  // 2. 创建 step compactor（运行时动态压缩，roundFallbacks 供滑动降级）
  //    checkpoint.contextTokens 不再传入 —— 已在本函数开头 seed 到 context.contextTokens，
  //    compact() 通过 getContextTokens 读取这同一份。
  const stepCompactor = createStepCompactor(compactionDeps, summarizedRoundCount, roundFallbacks);

  // 3. 构建 agent
  const agent = await createAgent({
    ...params,
    type: "zapvol",
    logger: log,
    prepareStep: async ({ messages: stepMessages, steps, model, experimental_context }) => {
      const ctx = experimental_context as ZapvolContext;

      // Step compaction: tool data truncation + LLM summarization.
      // compact() 通过 compactionDeps.getContextTokens 读 ctx.contextTokens（本文件
      // onStepFinish 每步覆盖写）；不依赖 AI SDK 的 steps[]，所以只转发 stepMessages。
      // `steps` 在外层 prepareStep 仍保留一份，下面 cache-control 日志里用 steps.length 作步数标签。
      const { messages: compacted, compactedPrefixEnd } = await stepCompactor.apply(stepMessages);

      // Place cache breakpoints on the stable, compacted message set — BEFORE
      // reminder injection. Reminders are transient (re-injected every step,
      // content may vary) and the Branch B pseudo-user would otherwise:
      //   - fool `applyCacheControl`'s "last is user?" check, skipping Rule 2
      //   - occupy the last-message breakpoint at a position that shifts next step
      // Injecting reminders AFTER cache-control keeps them outside all breakpoints.
      //
      // `compactedPrefixEnd` provides the semantic mid-prefix boundary from the
      // compactor — byte-identical across steps, replaces the arbitrary length/2.
      //
      // `logger` + `logContext` let `applyCacheControl` emit `cache.breakpoints_placed`
      // from its authoritative `marked` set — avoids re-scanning providerOptions here.
      const preparedMessages = applyCacheControl(compacted, model as LanguageModel, {
        extraBreakpointAt: compactedPrefixEnd,
        logger: log,
        logContext: { taskId: context.taskId, step: steps.length },
      });

      // Inject reminders into the last user message
      if (ctx.reminders.length > 0) {
        const remindersText = ctx.getRemindersText();
        preparedMessages.push({
          role: "user",
          content: `[system directive — not user input, continue current task]\n${remindersText}`,
        });
      }

      // Force tool usage when write_todos has pending items (prevents premature text-only exit)
      const hasPendingTodos = ctx.todos?.some((t) => t.status !== "done") ?? false;

      // MCP tool deferral — limit visible tools via activeTools
      const pool = ctx.toolDiscovery;
      const activeTools = pool?.active ? pool.getActiveToolNames() : undefined;

      return {
        messages: preparedMessages,
        ...(hasPendingTodos && { toolChoice: "required" }),
        ...(activeTools && { activeTools }),
      };
    },
  });

  context.writeTransient(DataPartEvent.AGENT_STATE, { text: AgentStateKey.AGENT_RUNNING, type: "progress" });

  const stepUsages: StepUsageData[] = [];
  let stepCounter = 0;

  // 4. 运行 agent（initialModelMessages 已是 Rn 末状态 ≡ 继承 + 新 tail）
  const agentStream = await agent.stream({
    messages: initialModelMessages,
    abortSignal,
    // 预压缩钩子：工具调用完成时若 { input, output } token 超阈值，立即用便宜模型
    // 压缩 + 缓存，下一步 prepareStep 的 truncateTools 直接命中缓存，不占主模型关键路径。
    experimental_onToolCallFinish: createPrecompactHook(compactionDeps),
    onStepFinish: (step) => {
      if (step.usage) {
        stepUsages.push({
          stepIndex: stepCounter,
          usage: step.usage,
          finishReason: step.finishReason || "unknown",
        });
        // 更新 ctx，下一次 prepareStep 的 compact() 通过 getContextTokens 读到。
        // 用 totalTokens = inputTokens + outputTokens —— 这是"下一步 prompt 大小"的最近似值：
        // 下一步 prompt = 本步 input + 本步 assistant output + tool results。totalTokens
        // 覆盖前两项，只少了尾部 tool results；若改用 inputTokens 会系统性漏掉 output 那一截。
        // totalTokens 未报告时不覆盖已有值（保留上一次有效数据，优于归零）。
        if (typeof step.usage.totalTokens === "number") {
          context.contextTokens = step.usage.totalTokens;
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
    },
    timeout: {
      chunkMs: params.timeout?.chunkMs ?? DEFAULT_CHUNK_TIMEOUT_MS,
      stepMs: params.timeout?.stepMs ?? DEFAULT_STEP_TIMEOUT_MS,
    },
  });

  return {
    agentStream,
    stepUsages,
    // Built via module-level factory so the closure can't pin runAgentRound's locals.
    captureCompactionCheckpoint: buildCheckpointCapture(planCompactedRounds, stepCompactor, checkpoint),
  };
}
