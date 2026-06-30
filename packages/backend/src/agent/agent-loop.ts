import {
  ToolLoopAgent,
  type LanguageModel,
  type PrepareStepFunction,
  type StreamTextResult,
  type ToolLoopAgentOnStepFinishCallback,
  type ToolSet,
} from "ai";


import type { Logger } from "../logger";
import { estimateToolsTokens } from "../utils/token-utils";
import {
  createCompactionDeps,
  createCompactionEngine,
  createOnToolCallFinish,
  createToolCompactor,
  estimateTokens,
  type StepCompactor,
} from "./compaction";
import { computeBudgetPolicy } from "./compaction/budget";
import type { ZapvolContext } from "./context";
import { createCompactionModelFactory, createModel, markPrefixCacheBoundary } from "./model";
import { promptBuilder } from "./prompt-builder";
import { toolRegistry } from "./tools";
import { type AgentLoopParams, type StepUsageData } from "./types";

/** 默认超时值——业务层未指定时兜底 */
const DEFAULT_CHUNK_TIMEOUT_MS = 120_000;
const DEFAULT_STEP_TIMEOUT_MS = 300_000;

/**
 * 跨 prepareStep / onStepFinish 共享的本步 telemetry scratch。
 *
 * prepareStep 算出"我们预测本步将消耗 X input tokens"后写入;
 * onStepFinish 拿到 Anthropic 实测 inputTokens 后读出来作对比,emit telemetry event。
 *
 * 单一字段 + 单一所有者(agentLoop 闭包),避免污染 ZapvolContext schema。
 */
interface StepTelemetryScratch {
  predictedInputTokens?: number;
  /** epoch ms at prepareStep entry — onStepFinish reads it to derive durationMs. */
  stepStartedAt?: number;
  /** Tools active this step after MCP narrowing (undefined ⇒ no narrowing). */
  activeToolCount?: number;
  /** Tokens shaved by this step's prepare-time message compaction (pre − post). */
  compactionSavedTokens?: number;
  /** Whether a reminder was injected this step. */
  reminderFired?: boolean;
}

/**
 * 构建 `agent.stream` 的 prepareStep 回调。
 *
 * 流水线：tool compact / drop → 在稳定尾块（reminder 前）放单个 cache 断点 → 追加瞬态 reminders（落在断点外）
 * → 通过 `activeTools` 收窄 MCP 工具面。
 *
 * cache 断点是 block 级、恒落在"reminder 之前的最后一块"，覆盖 system + tools + 全历史前缀（写一次、步步读）。
 * 详见 `markPrefixCacheBoundary`。
 */
function createPrepareStep(
  stepCompactor: StepCompactor,
  log: Logger,
  taskId: string,
  beforeStep: (() => Promise<void> | void) | undefined,
  systemTokens: number,
  toolsTokens: number,
  telemetry: StepTelemetryScratch,
): PrepareStepFunction<ToolSet> {
  return async ({ messages: stepMessages, steps, model, experimental_context }) => {
    const ctx = experimental_context as ZapvolContext;

    // 本步起点掐表 —— onStepFinish 据此算 durationMs(纯遥测,不影响流程)。
    telemetry.stepStartedAt = Date.now();

    // Caller-provided side-effect hook (team-member 注入身份 / 邮件 / 任务,主流程不用)。
    if (beforeStep) await beforeStep();

    const { messages: compactedMessages } = await stepCompactor.apply(stepMessages);

    // 本步 prepare-time 压缩省下的 token(pre − post 估算)—— 遥测信号,衡量压缩 ROI。
    telemetry.compactionSavedTokens = Math.max(0, estimateTokens(stepMessages) - estimateTokens(compactedMessages));

    // 在追加 reminder **之前**放 cache 断点:此刻尾块是稳定历史,断点据此落在 reminder 前,
    // 覆盖 system + tools + 全历史(写一次、后续步步读)。block 级,合并后仍稳停在 reminder 前。
    const preparedMessages = markPrefixCacheBoundary(compactedMessages, model as LanguageModel, {
      logger: log,
      logContext: { taskId, step: steps.length },
      stepIndex: steps.length,
    });

    // Reminders 作为尾部 user-role message 追加在 cache 断点之后(瞬态,落在缓存前缀之外)。
    // AI SDK 的 anthropic adapter 会把它和前序同 role 消息合并,最终模型看到单条 user message:
    // [...stable blocks(末块已带 block 级断点), <task_reminder> text block]。reminder 每步内容/位置
    // 都在变,必须排除在缓存前缀外,否则下一步前缀在 reminder 处分叉 → 本步写永远读不回。
    //
    // 不加 `[system directive ...]` 前缀:这种字面量会触发 Claude 训练里"疑似 prompt injection"的反射弧。
    // `<task_reminder>` 是应用协议(在三大 system prompt 里声明),模型从指令里学到它的权威性。
    telemetry.reminderFired = ctx.reminders.length > 0;
    if (ctx.reminders.length > 0) {
      preparedMessages.push({
        role: "user",
        content: ctx.getRemindersText(),
      });
    }

    const pool = ctx.toolDiscovery;
    const activeTools = pool?.active ? pool.getActiveToolNames() : undefined;
    telemetry.activeToolCount = activeTools?.length;

    // 算"本步预测 input tokens" = systemTokens + toolsTokens + messages 估算。
    // 写到 telemetry scratch 给 onStepFinish 跟 Anthropic 实测对比。
    // 注意:reminders 已 push 进 preparedMessages,所以这里 estimateTokens 自动覆盖。
    telemetry.predictedInputTokens = systemTokens + toolsTokens + estimateTokens(preparedMessages);

    return {
      messages: preparedMessages,
      ...(activeTools && { activeTools }),
    };
  };
}

/**
 * 构建 `agent.stream` 的 onStepFinish 回调。
 *
 * 副作用:把 StepUsageData 推入 `stepUsages`(返给调用方用于计费/遥测)+ emit 本步遥测。
 *
 * per-tool LLM 预压不在 onStepFinish 内做 —— 改用 `experimental_onToolCallFinish`(per-tool,
 * 时机更精确,错误隔离更好)。SDK 类型签名未暴露此 callback,但 ToolLoopAgent.stream
 * 内部 `...options` rest pattern 透传到 streamText(`index.mjs:8286-8300`),runtime 行为
 * 正确。调用点用 `@ts-expect-error` 标注此 SDK 类型漏列。
 *
 * `stepCounter` 留在闭包内，agentLoop 从不外部读取。
 */
function createOnStepFinish(
  stepUsages: StepUsageData[],
  telemetry: StepTelemetryScratch,
): ToolLoopAgentOnStepFinishCallback<ToolSet> {
  let stepCounter = 0;
  return (step) => {
    if (step.usage) {
      // Drop the provider `raw` blob — nobody reads it, and it needn't linger in
      // the per-step buffer until turn-end flush. Everything else on usage stays.
      const { raw: _raw, ...u } = step.usage;
      const predicted = telemetry.predictedInputTokens;
      const toolNames = step.toolCalls?.map((c) => c.toolName) ?? [];
      const warnings = step.warnings?.length
        ? step.warnings.map((w) => ("message" in w && w.message ? w.message : w.type))
        : undefined;

      // AI SDK 6 把 Anthropic 的 cache_creation/cache_read 归一化进 inputTokenDetails。
      stepUsages.push({
        stepIndex: stepCounter,
        usage: u,
        finishReason: step.finishReason || "unknown",
        model: step.response?.modelId,
        startedAt: telemetry.stepStartedAt,
        durationMs: telemetry.stepStartedAt != null ? Date.now() - telemetry.stepStartedAt : undefined,
        predictedInputTokens: predicted,
        cacheReadTokens: u.inputTokenDetails?.cacheReadTokens,
        cacheCreationTokens: u.inputTokenDetails?.cacheWriteTokens,
        activeToolCount: telemetry.activeToolCount,
        toolCallCount: toolNames.length,
        toolNames,
        compactionSavedTokens: telemetry.compactionSavedTokens,
        reminderFired: telemetry.reminderFired ?? false,
        warnings,
        responseId: step.response?.id,
      });

      // 重置 scratch,防止下一步无 prepareStep 调用(SDK 边界)时读到陈旧值。
      telemetry.predictedInputTokens = undefined;
      telemetry.stepStartedAt = undefined;
      telemetry.activeToolCount = undefined;
      telemetry.compactionSavedTokens = undefined;
      telemetry.reminderFired = undefined;
    }
    stepCounter++;
  };
}

/**
 * agentLoop 的结果——main / subagent / team-member 三类 consumer 共同消费。
 *
 * `agentStream` / `stepUsages`：流式输出，在活动流中消费。返回纯对象,以便调用方释放
 * runResult 引用,让底层 StreamTextResult + stepRunner 被 GC。
 *
 * 工具压缩态活在 durable store(按 toolCallId),无跨 stream / 跨 turn 续命快照 —— 故不再有
 * `captureTurnCheckpoint`,也不再跨 turn 传 token 锚点(每 turn 由 buildTurnInput 重建 prefix)。
 */
export interface AgentLoopResult {
  agentStream: StreamTextResult<ToolSet, never>;
  stepUsages: StepUsageData[];
}

/**
 * Agent turn 的不变编排:buildTurnInput → 构建 ToolLoopAgent → 启动流。
 *
 * 这是 main / subagent / team-member 三类 turn 共享的 kernel —— 它们的差异(skill 是否激活、
 * stream 怎么消费、prepareStep 是否要叠 RT 事件)由各自的 consumer 处理,本函数不关心。
 *
 * 一次调用 = 一次 `agent.stream(...)`,内部由 ToolLoopAgent 的 step 循环驱动多次 LLM 往返。
 * 一个 DB 层的 turn(user/assistant 消息对)通常由一次本函数调用覆盖,断点续传等场景下同一 turn
 * 可能跨多次调用。
 *
 * 函数 return 时,raw stream 尚未被消费 —— 调用方拿到 handle 后自行驱动消费;
 * `stepUsages` 是 caller 共享的可变数组,onStepFinish 在消费过程中填充。
 *
 * 流程:
 * 1. buildTurnInput —— 读 task_compaction 渲染 prefix
 * 2. createToolCompactor + createStepCompactor —— 构建运行时压缩器
 * 3. 装 ToolLoopAgent —— model + sandbox-capability-filtered tools + prompt(由 kind 选段) + prepareStep
 * 4. agent.stream —— 启动;prepareStep 每步用 stepCompactor 做工具截断 + cache control
 *
 * 入参的 `messages` 应该是 caller 已经完成了所有"轮次外预处理"的版本(例如 main 流程的 skill 注入)。
 * agentLoop 只负责压缩与还原,不做任何消息内容层面的语义改写。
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
    logger,
    beforeStep,
  } = params;
  const log = logger.child({ module: "agent-loop" });

  // 1. 先 build model + instructions + tools —— 顺序上挪到 compactionDeps 之前,
  // 为了能实测 W_system / W_tools 并喂给 computeBudget(否则默认 10K+5K 误差很大)。
  const model = createModel(config.modelId, config.providerKey);

  const instructions = await promptBuilder.build(
    {
      context,
      toolKeys: config.toolKeys,
      memory,
      extraInstructions,
      kind,
    },
    model,
  );

  const coreTools = await toolRegistry.instantiateTools(config.toolKeys, context);
  const tools = mcpTools ? { ...coreTools, ...mcpTools } : coreTools;

  // 实测 system prompt + tools 定义的 token 数。`computeBudget` 优先用这里实测的值,
  // 不再走 SYSTEM_TOKENS_DEFAULT(10K)/ TOOLS_TOKENS_DEFAULT(5K) 兜底 —— 大 tier
  // (BUA + filesystem + kanban + MCP)实际 system+tools 可达 30-60K,默认值高估 W_eff 后
  // trigger 偏迟,极端情况下 throw 直接抛错。
  const systemTokens = estimateTokens(instructions);
  const toolsTokens = await estimateToolsTokens(tools, log);

  // 2. logger 传 parent（不是 log child）—— compaction 子模块各自 .child({ module: "step-compactor" | ... })，
  // 给 parent 才能让它们的标签平级，而不是嵌套成 "agent-loop/step-compactor"。
  const compactionDeps = createCompactionDeps({
    taskId: context.taskId,
    // userId only when BYOK compaction is active — it's the worker's signal to re-resolve
    // the user's key. Undefined (platform) → summarize runs via gateway.
    userId: config.compactionUserKeys ? context.userId : undefined,
    sandbox: context.sandbox,
    createModel: createCompactionModelFactory({ userKeys: config.compactionUserKeys }),
    contextWindow: config.contextWindow,
    compactionModel: config.compactionModel,
    compactionFallbackModelId: config.compactionFallbackModelId,
    compactionEngine: config.compactionEngine,
    logger,
    // Tool dedupe —— 按 toolName 查 config.resourceKey,工具自己声明 dedup 语义。
    // ServerToolConfig 可能是工具组(filesystem 含 read_file/ls/...),钩子内部按 toolName 分发。
    resourceKeyOf: (toolName, input) => toolRegistry.getConfigByName(toolName)?.resourceKey?.(toolName, input) ?? null,
    // 实测 W_system / W_tools —— computeBudget 读 deps,opts 不传时走真实值
    systemTokens,
    toolsTokens,
    // Compaction repos —— 主 agent 在 composition root 把它们挂到 context.toolDeps
    // (task-orchestrator / desktop handler)。从 context 取回,否则 buildTurnInput
    // 拿不到 compactionRepo、in-loop tool-compaction 也写不进 store。
    // 隔离路径(subagent / chat / benchmark / 单测)这两项为 undefined —— buildTurnInput
    // 据此降级为无 Task Context,summarize 不入队。
    compactionRepo: context.toolDeps.compactionRepo,
    toolCompactionRepo: context.toolDeps.toolCompactionRepo,
  });

  log.info("compaction.budget_inputs_measured", {
    taskId: context.taskId,
    systemTokens,
    toolsTokens,
    contextWindow: config.contextWindow,
  });

  // Persist the compaction-budget snapshot for admin oversight. Server-only: the repo
  // is undefined on desktop / isolated paths (subagent / chat / benchmark) → skipped.
  // Append-on-change keeps one row per (model, toolset); admin reads the latest to draw
  // the trigger line against per-step input tokens. Fire-and-forget — never block the turn.
  const taskBudgetRepo = context.toolDeps.taskBudgetRepo;
  if (taskBudgetRepo) {
    const policy = computeBudgetPolicy(compactionDeps);
    void taskBudgetRepo
      .saveIfChanged({
        taskId: context.taskId,
        contextWindow: config.contextWindow,
        systemTokens,
        toolsTokens,
        wEff: policy.wEff,
        trigger: policy.trigger,
        stop: policy.stop,
        modelId: config.modelId,
      })
      .catch((err: unknown) => log.warn("task_budget.snapshot_failed", { taskId: context.taskId, err }));
  }

  // 2. 选定压缩引擎(rolling 默认 / segmented 实验,按 deps.compactionEngine),loop 只认接口。
  const compactionEngine = createCompactionEngine(compactionDeps);

  // Turn 起手消息准备 —— prefix:[user: Task Context] + [raw 窗口] + [tail]
  // (rolling 渲染一条累计摘要,segmented 渲染逐轮摘要窗口 + dropped-index)。
  const { modelMessages } = await compactionEngine.buildTurnInput(messages);

  log.info("stream.messages_prepared", {
    taskId: context.taskId,
    inputMessages: messages.length,
    modelMessages: modelMessages.length,
  });

  // 3. 工具压缩:通用 store 工厂(引擎无关)。hook 写 store、runner 读 store —— 共享同一
  //    toolCompactor 实例(write-through 缓存一致)。onToolCallFinish 钩子在 stream 处内联构造。
  const toolCompactor = createToolCompactor(compactionDeps);
  const stepCompactor = compactionEngine.createStepCompactor(toolCompactor);

  // 装 ToolLoopAgent —— model / tools / instructions 已在前面 build,
  // 仅在这里组装到 agent。没有"策略决策":model / tools / stop conditions / kind 都由 caller
  // 通过 config + params 决定。
  log.info("agent.created", {
    taskId: context.taskId,
    modelId: config.modelId,
    maxSteps: config.maxSteps,
    kind: kind ?? "main",
    toolCount: Object.keys(tools).length,
    coreToolCount: Object.keys(coreTools).length,
    mcpToolCount: mcpTools ? Object.keys(mcpTools).length : 0,
    toolKeyCount: config.toolKeys.length,
    stopConditions: config.stopConditions.length,
  });

  // 跨 prepareStep / onStepFinish 共享的本步遥测 scratch(必须早于 new ToolLoopAgent —
  // prepareStep 在 agent 构造时绑定)
  const telemetry: StepTelemetryScratch = {};

  const agent = new ToolLoopAgent({
    id: context.taskId,
    model,
    instructions,
    tools,
    stopWhen: config.stopConditions,
    prepareStep: createPrepareStep(
      stepCompactor,
      log,
      context.taskId,
      beforeStep,
      systemTokens,
      toolsTokens,
      telemetry,
    ),
    experimental_context: context,
  });
  // 暴露给下游 skill gating(view-skill.tool.ts / user-activation.ts)读取。
  context.toolKeys = [...config.toolKeys];

  const stepUsages: StepUsageData[] = [];

  // 5. 启动 agent stream(modelMessages 已是 Rn 末状态 ≡ 继承 + 新 tail)
  const agentStream = await agent.stream({
    messages: modelMessages,
    abortSignal,
    onStepFinish: createOnStepFinish(stepUsages, telemetry),
    // per-tool 预压钩子:工具完成超阈值即 `compact()` 写 durable store(按 toolCallId),
    // 下一 prepareStep 的 runner 按预算 `findCompactedPart` 读回 —— 不再有内存 Map / 续命。
    // SDK 类型签名未列出 experimental_onToolCallFinish,但 ToolLoopAgent.stream 内部
    // `...options` rest pattern 透传给 streamText(`node_modules/ai/dist/index.mjs:8286-8300`),
    // runtime callback 正常调用;@ts-expect-error 仅标注此参数漏列(值本身已正确类型化)。
    // @ts-expect-error - experimental_onToolCallFinish 在 AgentStreamParameters 类型上未列,但 runtime 透传到 streamText
    experimental_onToolCallFinish: createOnToolCallFinish(compactionDeps, toolCompactor),
    timeout: {
      chunkMs: timeout?.chunkMs ?? DEFAULT_CHUNK_TIMEOUT_MS,
      stepMs: timeout?.stepMs ?? DEFAULT_STEP_TIMEOUT_MS,
    },
  });

  return {
    agentStream,
    stepUsages,
  };
}
