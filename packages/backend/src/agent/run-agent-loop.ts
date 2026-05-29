import {
  ToolLoopAgent,
  type LanguageModel,
  type PrepareStepFunction,
  type StreamTextResult,
  type ToolLoopAgentOnStepFinishCallback,
  type ToolSet,
} from "ai";

import type { CompactBoundaryMetadata } from "@zapvol/common";

import type { Logger } from "../logger";
import {
  createCompactionDeps,
  createOnToolCallFinish,
  createStepCompactor,
  findLastCompactBoundary,
  prepareRoundMessages,
} from "./compaction";
import type { MessageCompaction, RoundReplacement } from "./compaction/types";
import type { ZapvolContext } from "./context";
import { applyCacheControl, createModel } from "./model";
import { promptRegistry } from "./prompt-registry";
import { toolRegistry } from "./tools";
import {
  EMPTY_COMPACTION_CHECKPOINT,
  type AgentLoopParams,
  type CompactionCheckpoint,
  type StepUsageData,
} from "./types";

/** 默认超时值——业务层未指定时兜底 */
const DEFAULT_CHUNK_TIMEOUT_MS = 120_000;
const DEFAULT_STEP_TIMEOUT_MS = 300_000;

type StepCompactor = ReturnType<typeof createStepCompactor>;

/**
 * 构建 `agent.stream` 的 prepareStep 回调。
 *
 * 流水线：compact（Ct/Cs/Cr）→ 在稳定的压缩前缀上放 cache 断点 → 在 cache control
 * 之后追加 reminders（瞬态，必须在断点外）
 * → 通过 `activeTools` 收窄 MCP 工具面。
 *
 * `compactedPrefixEnd` 是压缩器给出的 byte-identical 前缀中点——替代 `applyCacheControl`
 * 默认的 length/2 任意切分。
 */
function createPrepareStep(
  stepCompactor: StepCompactor,
  log: Logger,
  taskId: string,
  beforeStep: (() => Promise<void> | void) | undefined,
): PrepareStepFunction<ToolSet> {
  // 跨 prepareStep 追踪上一步的 compactedPrefixEnd —— C3/C4 触发时若它移动,
  // applyCacheControl 同时放新旧位置（双 breakpoint）让本步至少 hit 到旧点。
  let priorCompactedPrefixEnd = -1;

  return async ({ messages: stepMessages, steps, model, experimental_context }) => {
    const ctx = experimental_context as ZapvolContext;

    // Caller-provided side-effect hook (team-member 注入身份 / 邮件 / 任务,主流程不用)。
    // 早于压缩,使 hook 写入的 reminder 被本步的 compaction prepareStep 自动捕获追加。
    if (beforeStep) await beforeStep();

    const { messages: compactedMessages, compactedPrefixEnd } = await stepCompactor.apply(stepMessages);

    const preparedMessages = applyCacheControl(compactedMessages, model as LanguageModel, {
      extraBreakpointAt: compactedPrefixEnd,
      priorExtraBreakpointAt: priorCompactedPrefixEnd,
      stepIndex: steps.length,
      logger: log,
      logContext: { taskId, step: steps.length },
    });
    priorCompactedPrefixEnd = compactedPrefixEnd;

    // Reminders 作为额外的 user-role message 追加在 cache control 之后(瞬态, 必须在断点外)。
    // AI SDK 的 anthropic adapter 会把它和前序同 role 消息合并(mergeConsecutiveSameRole),
    // 最终模型看到的是单条 user message:
    // [...tool_result blocks, <task_reminder> text block]。
    //
    // 不再加 `[system directive ...]` 前缀:这种字面量会触发 Claude 训练里"疑似 prompt injection" 的反射弧。
    // `<task_reminder>` 是应用协议(在三大 system prompt 里声明),模型从指令里学到它的权威性,
    // 不依赖 Anthropic 训练里的 system 通道权重。
    if (ctx.reminders.length > 0) {
      preparedMessages.push({
        role: "user",
        content: ctx.getRemindersText(),
      });
    }

    const pool = ctx.toolDiscovery;
    const activeTools = pool?.active ? pool.getActiveToolNames() : undefined;

    return {
      messages: preparedMessages,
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
 * C2 工具预压不在 onStepFinish 内做 —— 改用 `experimental_onToolCallFinish`(per-tool,
 * 时机更精确,错误隔离更好)。SDK 类型签名未暴露此 callback,但 ToolLoopAgent.stream
 * 内部 `...options` rest pattern 透传到 streamText(`index.mjs:8286-8300`),runtime 行为
 * 正确。调用点用 `@ts-expect-error` 标注此 SDK 类型漏列。
 *
 * `stepCounter` 留在闭包内，runAgentLoop 从不外部读取。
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
 * 为何放模块级:若闭包内联在 runAgentLoop 里,其词法作用域会钉住该函数的所有局部 ——
 * agentStream(庞大的 StreamTextResult + 缓冲区)、messages、compactionMap、params、
 * agent 等 —— 只要调用方还持有闭包引用就无法 GC。模块级定义保证可达绑定只有列出的参数;
 * orchestrator 一释放 runResult 引用,stream/params 即可立即 GC。
 *
 * **三件事:**
 * - `newBoundary` —— 本轮压缩态相比上次压缩标记有新增 round → 描述新压缩标记该写什么
 *   (累积分区,从旧到新);否则 null。finalizeRound 据此 append 一条 meta message。
 * - `inProgressRound` —— stepCompactor 内存 toolMap + 已激活 Cr 数,HITL pause 跨 loop
 *   续命用。Round 自然完成 → finalizeRound 清空;HITL pause → 持久化到 task.metadata。
 * - `lastStepTotalTokens` —— 不在此闭包中(它在 ZapvolContext.lastStepTotalTokens,
 *   由 onStepFinish 持续覆盖)。finalizeRound 取 contextUsage 写入。
 *
 * 错误路径一致性:返回的闭包是 *调用时刻的快照*,不是 stepCompactor 可变状态的活绑定。
 * AI SDK 6 的 `createUIMessageStream` 对所有终态(成功、abort、含 prepareStep 抛出的
 * `ContextLengthError`)都触发 `onFinish` —— 所以 finalizeExecution 总会运行、调用本闭包、
 * 把失败前完成的压缩工作落库。
 */
/** @internal 暴露给单测使用,不属于模块公共 API。 */
export function createCheckpointCapture(
  setupCompactedRounds: { summarized: string[]; dropped: string[] },
  stepCompactor: StepCompactor,
  prevBoundary: CompactBoundaryMetadata | null,
  compactionMap: Map<string, MessageCompaction>,
): () => CompactionCheckpoint {
  return () => ({
    newBoundary: buildNewBoundary(
      setupCompactedRounds,
      stepCompactor.activatedRoundReplacements,
      prevBoundary,
      compactionMap,
    ),
    // inProgressRound 始终在 capture 时刻 snapshot;finalizeRound 据 awaitingHitl 决定是否持久化。
    inProgressRound: {
      toolCompactions: stepCompactor.serializedToolCompactions,
      activatedExtraRounds: stepCompactor.activatedExtraRounds,
    },
  });
}

/**
 * 比较本轮收尾的压缩态与最近压缩标记 —— 有新增即返回新压缩标记 metadata,否则 null。
 *
 * 累积语义:本轮 setup 阶段的 status tally + step-time 新激活的 round = 当前完整的累积分区。
 * 与 prevBoundary 比较 round 总数,多就有新增。新压缩标记是累积写(含 prev 的内容 + 新增),
 * 因为 `prepareRoundMessages` 永远只读最近一条压缩标记。
 *
 * triggeredBy:有 step-time 激活 → "C3"(简化;C4/C5 暂归入 C3),否则 "setup"。
 */
function buildNewBoundary(
  setupCompactedRounds: { summarized: string[]; dropped: string[] },
  activated: readonly RoundReplacement[],
  prevBoundary: CompactBoundaryMetadata | null,
  compactionMap: Map<string, MessageCompaction>,
): CompactBoundaryMetadata | null {
  const prevCount = prevBoundary?.rounds.length ?? 0;
  const currentCount = setupCompactedRounds.summarized.length + setupCompactedRounds.dropped.length + activated.length;
  if (currentCount <= prevCount) return null;

  // 累积分区,从旧到新:dropped → setup summarized → step-time activated
  // setup 阶段 dropped 一定是最旧的(applyCompressionPolicy Phase 2 从旧到新转 summary → dropped);
  // setup summarized 紧接其后;step-time activated 是 setup 时未压的 raw round 被升级为 summary,
  // 一定排在 setup summarized 之后(stepCompactor 从池头按序消费,池本身按 round 索引升序)。
  const rounds: CompactBoundaryMetadata["rounds"] = [];
  for (const id of setupCompactedRounds.dropped) {
    const c = compactionMap.get(id);
    rounds.push({
      assistantId: id,
      status: "dropped",
      originalTokens: c?.originalTokens ?? 0,
      summaryTokens: c?.summaryTokens ?? 0,
    });
  }
  for (const id of setupCompactedRounds.summarized) {
    const c = compactionMap.get(id);
    rounds.push({
      assistantId: id,
      status: "summary",
      originalTokens: c?.originalTokens ?? 0,
      summaryTokens: c?.summaryTokens ?? 0,
    });
  }
  for (const r of activated) {
    rounds.push({
      assistantId: r.assistantId,
      status: "summary",
      originalTokens: r.originalTokens,
      summaryTokens: r.summaryTokens,
    });
  }

  return {
    createdAt: Date.now(),
    subtype: "compact_boundary",
    rounds,
    triggeredBy: activated.length > 0 ? "C3" : "setup",
    preTokens: prevBoundary?.preTokens ?? 0,
  };
}

/**
 * runAgentLoop 的结果——main / subagent / team-member 三类 consumer 共同消费。
 *
 * 两类关注点：
 * - `agentStream` / `stepUsages`：流式输出，在活动流中消费
 * - `captureCheckpoint()`：三层压缩索引快照，在流完全 drain 之后调用（如 onFinish）。
 *   返回纯对象，以便调用方释放 runResult 引用，让底层 StreamTextResult + stepCompactor 被 GC。
 *   subagent / team-member 短命无前史，可以忽略该返回；main 必须落库给下一轮还原。
 */
export interface AgentLoopResult {
  agentStream: StreamTextResult<ToolSet, never>;
  stepUsages: StepUsageData[];
  /**
   * 把压缩状态快照成纯对象。
   *
   * 必须在流完全 drain 之后调用。三个索引描述 Rn 的最终压缩态，需由 finalizeRound 与
   * lastStepTotalTokens 一同落库。下一轮的 prepareRoundMessages 用它们做 per-round 前置还原,
   * 使初始态匹配 ZapvolContext.lastStepTotalTokens。
   */
  captureCheckpoint(): CompactionCheckpoint;
}

/**
 * Agent round 的不变编排:checkpoint seed → 三层压缩还原 → 构建 ToolLoopAgent → 启动流。
 *
 * 这是 main / subagent / team-member 三类 round 共享的 kernel —— 它们的差异(checkpoint 是否落库、
 * skill 是否激活、stream 怎么消费、prepareStep 是否要叠 RT 事件)由各自的 consumer 处理,本函数不关心。
 *
 * 一次调用 = 一次 `agent.stream(...)`,内部由 ToolLoopAgent 的 step 循环驱动多次 LLM 往返。
 * 一个 DB 层的 round(user/assistant 消息对)通常由一次本函数调用覆盖,断点续传等场景下同一 round
 * 可能跨多次调用。
 *
 * 函数 return 时,raw stream 尚未被消费 —— 调用方拿到 handle 后自行驱动消费;
 * `stepUsages` 是 caller 共享的可变数组,onStepFinish 在消费过程中填充。
 *
 * 流程:
 * 1. checkpoint seed —— 把上一轮末的 lastStepTotalTokens 播进 ctx
 * 2. prepareRoundMessages —— 三层压缩决策 + 跨轮次前置还原一体化
 * 3. createStepCompactor —— 构建运行时压缩器
 * 4. 装 ToolLoopAgent —— model + sandbox-capability-filtered tools + prompt(由 kind 选段) + prepareStep
 * 5. agent.stream —— 启动;prepareStep 每步用 stepCompactor 做工具/阶段/轮次截断 + cache control
 *
 * 入参的 `messages` 应该是 caller 已经完成了所有"轮次外预处理"的版本(例如 main 流程的 skill 注入)。
 * runAgentLoop 只负责压缩与还原,不做任何消息内容层面的语义改写。
 */
export async function runAgentLoop(params: AgentLoopParams): Promise<AgentLoopResult> {
  const {
    context,
    config,
    kind,
    messages,
    mcpTools,
    extraInstructions,
    memory,
    abortSignal,
    timeout,
    compactionMap = new Map(),
    checkpoint = EMPTY_COMPACTION_CHECKPOINT,
    logger,
    beforeStep,
  } = params;
  const log = logger.child({ module: "run-agent-loop" });

  // 1. 轮次起点：把 checkpoint 里"上一轮末的上下文 tokens"播进 ctx。
  // onStepFinish 会在每步后覆盖写这个字段，prepareStep 的 compact() 通过
  // compactionDeps.getLastStepTotalTokens 读到的永远是最新值。
  context.lastStepTotalTokens = checkpoint.lastStepTotalTokens;

  // logger 传 parent（不是 log child）—— compaction 子模块各自 .child({ module: "step-compactor" | ... })，
  // 给 parent 才能让它们的标签平级，而不是嵌套成 "run-agent-loop/step-compactor"。
  // getLastStepTotalTokens 闭包惰性读 context.lastStepTotalTokens —— onStepFinish 每步覆盖该字段,
  // 让每次 compact() 见到最新值,且 compaction 模块无需持有 ZapvolContext 引用。
  const compactionDeps = createCompactionDeps({
    taskId: context.taskId,
    sandbox: context.sandbox,
    createModel: (modelId: string) => createModel(modelId, config.providerKey),
    contextWindow: config.contextWindow,
    compactionModelId: config.compactionModelId,
    compactionFallbackModelId: config.compactionFallbackModelId,
    logger,
    getLastStepTotalTokens: () => context.lastStepTotalTokens,
    // C4 (K_RECENT 降级) 通过此回调注入 task_reminder 通知 agent。
    addReminder: (text) => context.addReminder(text),
    // Tier C1 (资源去重) —— 按 toolName 查 config.resourceKey,工具自己声明 dedup 语义。
    // ServerToolConfig 可能是工具组(filesystem 含 read_file/ls/...),钩子内部按 toolName 分发。
    resourceKeyOf: (toolName, input) => toolRegistry.getConfigByName(toolName)?.resourceKey?.(toolName, input) ?? null,
    // Audit service: 可选,caller 注入(server 端走 PG,desktop noop)
    auditService: params.auditService,
  });

  // 2. Round 起手消息准备:
  //    - round 层:从最近压缩标记派生 raw/summary/dropped 起点 + 超阈值时追加压缩
  //    - tool/stage 跨轮还原已删 —— R_{n-1} 在新轮 prefix 以 raw 形态出现,超 budget Cr 折叠救场
  //    输出的 modelMessages 状态 ≡ Rn 末 LLM 看到的简化形态(R_{n-1} 可能是 raw)
  //    roundReplacements 含全部 raw round 的 Cr precompute;protectedFromIndex 标 K_RECENT 边界
  const { modelMessages, summarizedRoundCount, roundReplacements, protectedFromIndex, setupCompactedRounds } =
    await prepareRoundMessages(messages, compactionMap, compactionDeps, checkpoint);

  // 压缩标记是压缩态权威源 —— captureCheckpoint 据此决定是否需要写新压缩标记。
  // 提早捕获(在 createStepCompactor 之前)避免后续 messages 引用钉住数组无法 GC。
  const prevBoundary = findLastCompactBoundary(messages);

  log.info("stream.messages_prepared", {
    taskId: context.taskId,
    inputMessages: messages.length,
    modelMessages: modelMessages.length,
    summarizedRoundCount,
    roundReplacements: roundReplacements.length,
    protectedFromIndex,
    setupSummarized: setupCompactedRounds.summarized.length,
    setupDropped: setupCompactedRounds.dropped.length,
    prevBoundaryRounds: prevBoundary?.rounds.length ?? 0,
    checkpoint,
  });

  // 3. 创建 step compactor（运行时动态压缩，roundReplacements 供 Cr 反应式激活）
  //    checkpoint.lastStepTotalTokens 不再传入 —— 已在本函数开头 seed 到 context.lastStepTotalTokens，
  //    compact() 通过 getLastStepTotalTokens 读取这同一份。
  //    protectedFromIndex 区分 C3 / C4 phase。
  //
  //    seed 优先级(三类互斥):
  //      ① checkpoint.inProgressRound (HITL pause/resume,同 round 续命) — 最高
  //      ② checkpoint.lastRoundToolMap (Path A 跨轮 Ct 继承,上一轮 RoundSummary 未 ready) — 次
  //      ③ undefined (cold start / 上一轮 Cr 已 ready) — 默认
  //
  //    Cr-ready 判定 + lastRoundToolMap 失效已在 prepareRoundMessages 完成,此处直接用
  //    checkpoint 内的值即可(但要重新核对 Cr ready —— prepareRoundMessages 内做的是
  //    "本轮 prefix 套用决策",这里 seed stepCompactor 是 step-level 重放;若上一轮 Cr 已 ready
  //    且 prepareRoundMessages 把 toolMap 抛弃了,这里仍 seed 会让 stepCompactor 重放压缩态,
  //    跟 prefix 不一致(prefix 用 Cr 形态,replay 用 Ct 形态)→ 必须同步丢弃)。
  const lastRoundCrReady =
    checkpoint.lastRoundToolMap != null &&
    compactionMap.get(checkpoint.lastRoundToolMap.assistantId)?.summaryTokens != null;
  const stepCompactorSeed =
    checkpoint.inProgressRound ??
    (checkpoint.lastRoundToolMap && !lastRoundCrReady
      ? { toolCompactions: checkpoint.lastRoundToolMap.toolCompactions, activatedExtraRounds: 0 }
      : undefined);

  const stepCompactor = createStepCompactor(
    compactionDeps,
    summarizedRoundCount,
    roundReplacements,
    protectedFromIndex,
    stepCompactorSeed,
  );

  // 4. 装 ToolLoopAgent —— model + sandbox-capability-filtered tools + system prompt + prepareStep。
  //    没有"策略决策":model / tools / stop conditions / kind 都由 caller 通过 config + params 决定。
  const model = createModel(config.modelId, config.providerKey);
  const capabilities = context.sandbox.capabilities;
  const effectiveToolKeys = toolRegistry.filterByCapabilities(config.toolKeys, capabilities);

  const instructions = await promptRegistry.build(
    {
      context,
      toolKeys: effectiveToolKeys,
      memory,
      extraInstructions,
      kind,
    },
    model,
  );

  const coreTools = await toolRegistry.instantiateTools(effectiveToolKeys, context, capabilities);
  const tools = mcpTools ? { ...coreTools, ...mcpTools } : coreTools;

  log.info("agent.created", {
    taskId: context.taskId,
    modelId: config.modelId,
    maxSteps: config.maxSteps,
    kind: kind ?? "main",
    toolCount: Object.keys(tools).length,
    coreToolCount: Object.keys(coreTools).length,
    mcpToolCount: mcpTools ? Object.keys(mcpTools).length : 0,
    effectiveToolKeys: effectiveToolKeys.length,
    stopConditions: config.stopConditions.length,
  });

  const agent = new ToolLoopAgent({
    id: context.taskId,
    model,
    instructions,
    tools,
    stopWhen: config.stopConditions,
    prepareStep: createPrepareStep(stepCompactor, log, context.taskId, beforeStep),
    experimental_context: context,
  });
  // 暴露给下游 skill gating(view-skill.tool.ts / user-activation.ts)读取。
  context.toolKeys = effectiveToolKeys;

  const stepUsages: StepUsageData[] = [];

  // 5. 启动 agent stream(modelMessages 已是 Rn 末状态 ≡ 继承 + 新 tail)
  const agentStream = await agent.stream({
    messages: modelMessages,
    abortSignal,
    onStepFinish: createOnStepFinish(context, stepUsages, log),
    // C2 预压钩子(per-tool):工具完成即压并写 stepCompactor 内存 toolMap,
    // 下一 prepareStep 的 Phase R 直接套用。SDK 类型签名未列出此字段,但
    // ToolLoopAgent.stream 内部 `...options` rest pattern 透传给 streamText
    // (`node_modules/ai/dist/index.mjs:8286-8300`),runtime callback 正常调用。
    // 类型层 @ts-expect-error 标注此漏列;若 SDK 升级补全签名,删此行注释即可。
    // @ts-expect-error - experimental_onToolCallFinish 在 AgentStreamParameters 类型上未列,但 runtime 透传到 streamText
    experimental_onToolCallFinish: createOnToolCallFinish(compactionDeps, stepCompactor.toolMap),
    timeout: {
      chunkMs: timeout?.chunkMs ?? DEFAULT_CHUNK_TIMEOUT_MS,
      stepMs: timeout?.stepMs ?? DEFAULT_STEP_TIMEOUT_MS,
    },
  });

  return {
    agentStream,
    stepUsages,
    // 走模块级工厂,避免闭包钉住 runAgentLoop 的局部。
    captureCheckpoint: createCheckpointCapture(setupCompactedRounds, stepCompactor, prevBoundary, compactionMap),
  };
}
