import type {
  LanguageModel,
  PrepareStepFunction,
  StreamTextResult,
  ToolLoopAgentOnStepFinishCallback,
  ToolSet,
} from "ai";

import { AgentStateKey, DataPartEvent } from "@zapvol/common";

import type { Logger } from "../logger";
import { createOnToolCallFinish, createStepCompactor, prepareInitialMessages } from "./compaction";
import type { CompactionDeps } from "./compaction";
import type { ZapvolContext } from "./context";
import { createAgent } from "./create-agent";
import { injectUserSkills } from "./inject-user-skills";
import { applyCacheControl, createModel } from "./model";
import {
  EMPTY_COMPACTION_CHECKPOINT,
  type AgentRoundParams,
  type CompactionCheckpoint,
  type StepUsageData,
} from "./types";

/** 默认超时值——业务层未指定时兜底 */
const DEFAULT_CHUNK_TIMEOUT_MS = 120_000;
const DEFAULT_STEP_TIMEOUT_MS = 300_000;

type StepCompactor = ReturnType<typeof createStepCompactor>;

/**
 * 装配每轮的 CompactionDeps 包。
 *
 * 与 `compaction/types.ts` 的 `createCompactionDeps` 不同：那个只覆盖最小形态
 * （无 storage override、无 fallback model、无 token-getter），不满足本场景。
 * 私有于本文件，避免为单一调用方扩大公共 API。
 *
 * `getLastStepTotalTokens` 闭包惰性读 `context.lastStepTotalTokens` —— onStepFinish
 * 每步覆盖该字段，使每次 `compact()` 都见到最新值，且 compaction 无需持有 ZapvolContext 引用。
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
 * 构建 `agent.stream` 的 prepareStep 回调。
 *
 * 流水线：compact（Ct/Cs/Cr）→ 在稳定的压缩前缀上放 cache 断点 → 在 cache control
 * 之后追加 reminders（瞬态，必须在断点外）→ 有未完成 todo 时设 `toolChoice: "required"`
 * → 通过 `activeTools` 收窄 MCP 工具面。
 *
 * `compactedPrefixEnd` 是压缩器给出的 byte-identical 前缀中点——替代 `applyCacheControl`
 * 默认的 length/2 任意切分。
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

    // Reminders 作为额外的 user-role message 追加在 cache control 之后(瞬态,
    // 必须在断点外)。AI SDK 的 anthropic adapter 会把它和前序同 role 消息合并
    // (mergeConsecutiveSameRole),最终模型看到的是单条 user message:
    // [...tool_result blocks, <task_reminder> text block]。
    //
    // 不再加 `[system directive ...]` 前缀:这种字面量会触发 Claude 训练里
    // "疑似 prompt injection" 的反射弧。`<task_reminder>` 是应用协议
    // (在三大 system prompt 里声明),模型从指令里学到它的权威性,
    // 不依赖 Anthropic 训练里的 system 通道权重。
    if (ctx.reminders.length > 0) {
      preparedMessages.push({
        role: "user",
        content: ctx.getRemindersText(),
      });
    }

    // const hasIncompleteTodos = ctx.todos?.some((t) => t.status !== "done") ?? false;
    const pool = ctx.toolDiscovery;
    const activeTools = pool?.active ? pool.getActiveToolNames() : undefined;

    return {
      messages: preparedMessages,
      // ...(hasIncompleteTodos && { toolChoice: "required" }),
      ...(activeTools && { activeTools }),
    };
  };
}

/**
 * 构建 `agent.stream` 的 onStepFinish 回调。
 *
 * 每步两个副作用：
 * 1. 把 StepUsageData 推入 `stepUsages`（返给调用方用于计费/遥测）。
 * 2. 覆盖 `context.lastStepTotalTokens`，让下一步 prepareStep 的 compact() 读到最新尺寸。
 *    `totalTokens = inputTokens + outputTokens` 是对"下一步 prompt 尺寸"最接近的代理值
 *    ——仅缺尾部 tool-results 段。provider 未报 totalTokens 时跳过覆盖（保留上次有效值，
 *    不要清零）。
 *
 * `stepCounter` 留在闭包内，runAgentRound 从不外部读取。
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
      // AI SDK 6 把 Anthropic 的 cache_creation/cache_read 归一化进 inputTokenDetails。
      // ratio 防止未上报 details 块的 provider 导致除零。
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
 * 返回一个仅捕获入参的 `captureCheckpoint` 闭包的模块级工厂。
 *
 * 为何放模块级：若闭包内联在 runAgentRound 里，其词法作用域会钉住该函数的所有局部
 * ——agentStream（庞大的 StreamTextResult + 缓冲区）、messages、compactionMap、params、
 * agent 等——只要调用方还持有闭包引用就无法 GC。模块级定义保证可达绑定只有列出的参数；
 * orchestrator 一释放 runResult 引用，stream/params 即可立即 GC。
 *
 * 跨轮累积——为何传 `prevCheckpoint`：
 *   `stepCompactor.compactedToolIds` / `compactedStageIds` 只反映 Rn 的运行时压缩
 *   （状态每轮从空开始）。若仅写这些进 checkpoint，Rn-1 的 ids 会丢失，Rn+1 的
 *   `restoreRoundCompactions` 将无法为仍是 raw 的轮次回放这些 tools/stages——尽管
 *   cache 还存着数据，对 LLM 看起来却是未压缩。
 *
 *   修复：把 Rn 的运行时 ids 与上轮 checkpoint 的 ids 取并集。语义类比
 *   `compactedRounds.summarized = setupCompactedRounds.summarized + runtime`——跨轮累计。
 *
 * 错误路径一致性：
 *   返回的闭包是*调用时刻的快照*，不是 stepCompactor 可变状态的活绑定。
 *   AI SDK 6 的 `createUIMessageStream` 对所有终态（成功、abort、含 prepareStep 抛出的
 *   `ContextLengthError`）都触发 `onFinish`——所以 `finalizeExecution` 总会运行、
 *   调用本闭包、把失败前完成的压缩工作落库。若 runAgentRound 自身在闭包就位前抛出，
 *   finalizeRound 收到 undefined 压缩参数，`task-service.ts` 通过
 *   `if (lastStepTotalTokens)` 守卫跳过元数据更新——DB 停留在上次成功轮次的 checkpoint，
 *   不会有损坏的中间态落库。
 */
/** @internal 暴露给单测使用，不属于模块公共 API。 */
export function createCheckpointCapture(
  setupCompactedRounds: { summarized: number; dropped: number },
  stepCompactor: StepCompactor,
  prevCheckpoint: CompactionCheckpoint,
): () => CompactionCheckpoint {
  // 一次性冻结上轮 id 列表，让闭包捕获常量而非活引用。
  const prevToolIds = prevCheckpoint.compactedToolIds;
  const prevStageIds = prevCheckpoint.compactedStageIds;
  return () => ({
    compactedRounds: {
      summarized: setupCompactedRounds.summarized + stepCompactor.roundCompactedCount,
      dropped: setupCompactedRounds.dropped,
    },
    // 与上轮 checkpoint 取并集；Set 去重处理（罕见的）id 碰撞。
    compactedToolIds: [...new Set([...prevToolIds, ...stepCompactor.compactedToolIds])],
    compactedStageIds: [...new Set([...prevStageIds, ...stepCompactor.compactedStageIds])],
  });
}

/**
 * runAgentRound 的结果——task orchestrator（SSE）和 chat service（WS）共同消费。
 *
 * 两类关注点：
 * - `agentStream` / `stepUsages`：流式输出，在活动流中消费
 * - `captureCheckpoint()`：三层压缩索引快照，在流完全 drain 之后调用（如 onFinish）。
 *   返回纯对象，以便调用方释放 runResult 引用，让底层 StreamTextResult + stepCompactor 被 GC。
 */
export interface AgentRoundResult {
  agentStream: StreamTextResult<ToolSet, never>;
  stepUsages: StepUsageData[];
  /**
   * 把压缩状态快照成纯对象。
   *
   * 必须在流完全 drain 之后调用。三个索引描述 Rn 的最终压缩态，需由 finalizeRound 与
   * lastStepTotalTokens 一同落库。下一轮的 prepareInitialMessages 用它们做 per-round 前置还原,
   * 使初始态匹配 ZapvolContext.lastStepTotalTokens。
   */
  captureCheckpoint(): CompactionCheckpoint;
}

/**
 * 执行一次 agent.stream：消息准备（三层压缩还原）→ 构建 ToolLoopAgent → 执行
 * → 返回流 + checkpoint 快照。
 *
 * 一次调用 = 一次 `agent.stream(...)`，内部由 ToolLoopAgent 的 step 循环驱动多次
 * LLM 往返。一个 DB 层的 round（user/assistant 消息对）通常由一次本函数调用覆盖，
 * 但断点续传等场景下同一 round 可能跨多次调用。
 *
 * 流程：
 * 1. prepareInitialMessages —— 三层压缩决策 + 跨轮次前置还原一体化
 * 2. createStepCompactor —— 构建运行时压缩器
 * 3. createAgent —— 构建 ToolLoopAgent（model + tools + prepareStep）
 * 4. agent.stream —— 运行，prepareStep 每步做工具截断 + LLM 摘要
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

  // 用户显式 skill 激活（`/skill-name` 协议）：解析首条 user message 开头的
  // `/skill-name` token，加载 SKILL.md 并以 `<task_reminder>` block 前置插入。
  // 在 prepareInitialMessages 之前完成，保证压缩 / 还原看到的就是已注入的版本。
  // 首轮真正解析 + 加载 + 审计；后续轮命中 `context.userSkillsCache`，仅做文本变换，
  // 跨轮 byte-identical 保证 prompt cache 命中。失败的 skill 附在末位 `<task_reminder>`。
  const skillResult = await injectUserSkills({ messages, context, log });
  if (skillResult.activated.length > 0 || skillResult.failures.length > 0) {
    log.info("skill.user_activation_applied", {
      taskId: context.taskId,
      activated: skillResult.activated,
      failures: skillResult.failures.map((f) => ({ skill: f.skillName, code: f.code })),
    });
  }

  const compactionDeps = buildCompactionDeps(params, context);

  context.writeTransient(DataPartEvent.AGENT_STATE, { text: AgentStateKey.AGENT_BUILDING, type: "progress" });

  // 1. 消息还原（三层前置压缩 + 还原一体化）：
  //    - round 层：按 checkpoint.compactedRounds 决定 raw/summary/dropped
  //    - tool / stage 层：buildResult 的 raw case 内部调用 restorePrevCompactions
  //                       按 checkpoint.compactedToolIds / compactedStageIds 套缓存
  //    输出的 initialModelMessages 状态 ≡ Rn 末 LLM 看到的状态，
  //    roundReplacements 的 roundStart 基于还原后 UIMessage 布局，位置天然正确
  const { initialModelMessages, summarizedRoundCount, roundReplacements, setupCompactedRounds } =
    await prepareInitialMessages(skillResult.messages, compactionMap, compactionDeps, checkpoint);

  log.info("stream.messages_prepared", {
    taskId: context.taskId,
    inputMessages: messages.length,
    modelMessages: initialModelMessages.length,
    summarizedRoundCount,
    roundReplacements: roundReplacements.length,
    setupCompactedRounds,
    checkpoint,
  });

  // 2. 创建 step compactor（运行时动态压缩，roundReplacements 供 Cr 反应式激活）
  //    checkpoint.lastStepTotalTokens 不再传入 —— 已在本函数开头 seed 到 context.lastStepTotalTokens，
  //    compact() 通过 getLastStepTotalTokens 读取这同一份。
  const stepCompactor = createStepCompactor(compactionDeps, summarizedRoundCount, roundReplacements);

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
    experimental_onToolCallFinish: createOnToolCallFinish(compactionDeps),
    onStepFinish: createOnStepFinish(context, stepUsages, log),
    timeout: {
      chunkMs: params.timeout?.chunkMs ?? DEFAULT_CHUNK_TIMEOUT_MS,
      stepMs: params.timeout?.stepMs ?? DEFAULT_STEP_TIMEOUT_MS,
    },
  });

  return {
    agentStream,
    stepUsages,
    // 走模块级工厂，避免闭包钉住 runAgentRound 的局部。
    captureCheckpoint: createCheckpointCapture(setupCompactedRounds, stepCompactor, checkpoint),
  };
}
