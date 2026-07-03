import {
  ToolLoopAgent,
  type GenerateTextOnStepEndCallback,
  type Instructions,
  type LanguageModel,
  type ModelMessage,
  type PrepareStepFunction,
  type StreamTextResult,
  type ToolSet,
} from "ai";

import { TOOL_NAME_EXECUTE, TOOL_NAME_TASK } from "@zapvol/common";

import type { Logger } from "../logger";
import { estimateToolsTokens } from "../utils/token-utils";
import {
  createCompactionDeps,
  createCompactionEngine,
  createOnToolExecutionEnd,
  createToolCompactor,
  estimateTokens,
  type CompactionDeps,
  type StepCompactor,
  type ToolCompactor,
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
/** 单个工具 execute() 的墙钟耗时上限(v7 `toolMs`)——从工具开始跑算起,不含模型生成。
 *  给无自管超时的工具(filesystem / 搜索 / mcp)兜底:卡死时比 stepMs 提前失败、让模型
 *  更快拿到 tool-error。注意是协作式 —— SDK 把它变成 AbortSignal.timeout 传给工具,
 *  工具需自己响应 abortSignal 才真停(shell / fetch / browser 都 honors)。execute / task 例外见下。 */
const DEFAULT_TOOL_TIMEOUT_MS = 120_000;

/**
 * 跨 prepareStep / onStepEnd 共享的本步 telemetry scratch。
 *
 * prepareStep 算出"我们预测本步将消耗 X input tokens"后写入;
 * onStepEnd 拿到 Anthropic 实测 inputTokens 后读出来作对比,emit telemetry event。
 *
 * 单一字段 + 单一所有者(agentLoop 闭包),避免污染 ZapvolContext schema。
 */
interface StepTelemetryScratch {
  predictedInputTokens?: number;
  /** epoch ms at prepareStep entry — onStepEnd reads it to derive durationMs. */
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
  instructionsTokens: number,
  toolsTokens: number,
  telemetry: StepTelemetryScratch,
): PrepareStepFunction<ToolSet, ZapvolContext> {
  return async ({ messages: stepMessages, steps, model, runtimeContext }) => {
    const ctx = runtimeContext;

    // 本步起点掐表 —— onStepEnd 据此算 durationMs(纯遥测,不影响流程)。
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

    // 算"本步预测 input tokens" = instructionsTokens + toolsTokens + messages 估算。
    // 写到 telemetry scratch 给 onStepEnd 跟 Anthropic 实测对比。
    // 注意:reminders 已 push 进 preparedMessages,所以这里 estimateTokens 自动覆盖。
    telemetry.predictedInputTokens = instructionsTokens + toolsTokens + estimateTokens(preparedMessages);

    return {
      messages: preparedMessages,
      ...(activeTools && { activeTools }),
    };
  };
}

/**
 * 构建 `agent.stream` 的 onStepEnd 回调。
 *
 * 副作用:把 StepUsageData 推入 `stepUsages`(返给调用方用于计费/遥测)+ emit 本步遥测。
 *
 * per-tool LLM 预压不在 onStepEnd 内做 —— 改用 `onToolExecutionEnd`(per-tool,
 * 时机更精确,错误隔离更好)。
 *
 * `stepCounter` 留在闭包内，agentLoop 从不外部读取。
 */
function createOnStepEnd(
  stepUsages: StepUsageData[],
  telemetry: StepTelemetryScratch,
  stepCompactor: StepCompactor,
  log: Logger,
): GenerateTextOnStepEndCallback<ToolSet> {
  let stepCounter = 0;
  return (step) => {
    if (step.usage) {
      // Drop the provider `raw` blob — nobody reads it, and it needn't linger in
      // the per-step buffer until turn-end flush. Everything else on usage stays.
      const { raw: _raw, ...u } = step.usage;

      // Feed the REAL prompt tokens (cache-inclusive total) back to the step compactor so its next
      // decision anchors on real usage + only the new increment is estimated (v3; no-op for v1/v2).
      if (u.inputTokens != null) stepCompactor.observeUsage?.(u.inputTokens);
      // Turn-end (terminal step = not continuing to another tool round): persist the final offset so
      // the NEXT turn's preflight seeds from it. Fire-and-forget; a miss just falls back to an older
      // offset next turn. `tool-calls` means the loop continues → not yet the end. Must `.catch` —
      // an unhandled rejection on a DB write would surface as a process-level unhandledRejection
      // (`?.().catch` short-circuits harmlessly for v1/v2, which don't implement persistCalibration).
      if (step.finishReason && step.finishReason !== "tool-calls") {
        stepCompactor.persistCalibration?.().catch((err: unknown) => {
          log.warn("compaction.persist_calibration_failed", { err });
        });
      }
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

/** `buildAgentInputs` 的产物:喂给 `new ToolLoopAgent` 的 model / instructions / toolset + 日志用的 core 工具数。 */
interface AgentInputs {
  model: LanguageModel;
  instructions: Instructions;
  tools: ToolSet;
  /** core(非 MCP)工具数 —— merge 前精确计数,给 agent.created 日志用(避免 total − mcp 减法在命名冲突时失真)。 */
  coreToolCount: number;
}

/**
 * 实例化 agent 的调用输入(model / instructions / tools)。
 *
 * `instructions` 与 `tools` 互不依赖(前者只需 model、后者只需 context),并行构建省一次串行往返
 * —— promptBuilder.build 在大 tier 上不便宜。
 *
 * 纯实例化:不做 token 度量、不碰压缩。度量挪到 `buildCompactionSetup`(其唯一消费者 computeBudget 同处),
 * 避免"度量和喂给 agent 的 artifact 不同源"的漂移。
 */
async function buildAgentInputs(params: AgentLoopParams): Promise<AgentInputs> {
  const { context, config, input } = params;
  const { kind, mcpTools, extraInstructions, memory } = input;

  const model = createModel(config.modelId, config.providerKey);
  const [instructions, coreTools] = await Promise.all([
    promptBuilder.build({ context, toolKeys: config.toolKeys, memory, extraInstructions, kind }, model),
    toolRegistry.buildToolSet(config.toolKeys, context),
  ]);
  const tools = mcpTools ? { ...coreTools, ...mcpTools } : coreTools;

  return { model, instructions, tools, coreToolCount: Object.keys(coreTools).length };
}

/** `buildCompactionSetup` 的产物:压缩运行时件 + turn 起手消息 + 实测预算尺寸。 */
interface CompactionSetup {
  compactionDeps: CompactionDeps;
  stepCompactor: StepCompactor;
  toolCompactor: ToolCompactor;
  modelMessages: ModelMessage[];
  /** 实测 W_instructions —— prepareStep 预测 + budget 快照都要读。 */
  instructionsTokens: number;
  /** 实测 W_tools —— 同上。 */
  toolsTokens: number;
}

/**
 * 压缩接线 + turn 起手消息渲染。
 *
 * 顺序由数据依赖锁死:实测 W_instructions / W_tools(来自 inputs)→ createCompactionDeps(computeBudget 要实测值)
 * → 选引擎 → buildTurnInput 渲染 prefix → tool / step compactor。
 *
 * 度量放这里而不是 buildAgentInputs:`instructionsTokens` 必须是**喂给 agent 的那份** instructions 量出来的,
 * 与其唯一消费者(budget)同处,杜绝跨层传旧值的漂移。
 *
 * `compactionEngine` 是函数局部、不挂返回值 —— 返回后即可 GC。
 */
async function buildCompactionSetup(
  params: AgentLoopParams,
  inputs: AgentInputs,
  log: Logger,
): Promise<CompactionSetup> {
  const { context, config, logger, input } = params;
  const { messages } = input;

  // 实测 system prompt + tools 定义的 token 数。computeBudget 优先用实测值,不走 INSTRUCTIONS_TOKENS_DEFAULT(10K)/
  // TOOLS_TOKENS_DEFAULT(5K) 兜底 —— 大 tier(BUA + filesystem + kanban + MCP)实际 system+tools 可达
  // 30-60K,默认值高估 W_eff 后 trigger 偏迟,极端情况下 throw 直接抛错。
  const instructionsTokens = estimateTokens(inputs.instructions);
  const toolsTokens = await estimateToolsTokens(inputs.tools, log);

  // logger 传 parent（不是 log child）—— compaction 子模块各自 .child({ module: "step-compactor" | ... })，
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
    // 实测 W_instructions / W_tools —— computeBudget 读 deps,opts 不传时走真实值
    instructionsTokens,
    toolsTokens,
    // Compaction repos —— 主 agent 在 composition root 把它们挂到 context.toolDeps
    // (task-orchestrator / desktop handler)。从 context 取回,否则 buildTurnInput
    // 拿不到 compactionRepo、in-loop tool-compaction 也写不进 store。
    // 隔离路径(subagent / chat / benchmark / 单测)这两项为 undefined —— buildTurnInput
    // 据此降级为无 Task Context,summarize 不入队。
    compactionRepo: context.toolDeps.compactionRepo,
    toolCompactionRepo: context.toolDeps.toolCompactionRepo,
    // v3 only: durable content-addressed snapshot store → cross-turn restore / iterative summary.
    // Absent on isolated paths (subagent / chat / benchmark / unit tests) → v3 runs in-memory.
    snapshotRepo: context.toolDeps.snapshotRepo,
  });

  log.info("compaction.budget_measured", {
    taskId: context.taskId,
    instructionsTokens,
    toolsTokens,
    contextWindow: config.contextWindow,
  });

  // 选定压缩引擎(rolling 默认 / v3 opt-in,按 deps.compactionEngine),loop 只认接口。
  const compactionEngine = createCompactionEngine(compactionDeps);

  // Turn 起手消息准备 —— prefix:[user: Task Context] + [raw 窗口] + [tail]
  // (rolling 渲染一条累计摘要,v3 渲染 unified-checkpoint + restore 后的 working-set)。
  const { modelMessages } = await compactionEngine.buildTurnInput(messages);

  log.info("stream.messages_prepared", {
    taskId: context.taskId,
    inputMessages: messages.length,
    modelMessages: modelMessages.length,
  });

  // 工具压缩:通用 store 工厂(引擎无关)。hook 写 store、runner 读 store —— 共享同一
  // toolCompactor 实例(write-through 缓存一致)。
  const toolCompactor = createToolCompactor(compactionDeps);
  const stepCompactor = compactionEngine.createStepCompactor(toolCompactor);

  return { compactionDeps, stepCompactor, toolCompactor, modelMessages, instructionsTokens, toolsTokens };
}

/**
 * Append-on-change 的 compaction-budget 快照,给 admin 画"触发线 vs 每步 input tokens"。
 *
 * Server-only:repo 在 desktop / 隔离路径(subagent / chat / benchmark)为 undefined → 跳过。
 * 纯观测副作用,fire-and-forget —— 绝不阻塞 turn,故从 runAgentLoop 读路径里抽出来单列。
 */
function saveBudgetSnapshot(
  compactionDeps: CompactionDeps,
  params: AgentLoopParams,
  sizes: { instructionsTokens: number; toolsTokens: number },
  log: Logger,
): void {
  const { context, config } = params;
  const repo = context.toolDeps.taskBudgetRepo;
  if (!repo) return;

  const policy = computeBudgetPolicy(compactionDeps);
  void repo
    .saveIfChanged({
      taskId: context.taskId,
      contextWindow: config.contextWindow,
      instructionsTokens: sizes.instructionsTokens,
      toolsTokens: sizes.toolsTokens,
      wEff: policy.wEff,
      trigger: policy.trigger,
      stop: policy.stop,
      modelId: config.modelId,
    })
    .catch((err: unknown) => log.warn("task_budget.snapshot_failed", { taskId: context.taskId, err }));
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
  agentStream: StreamTextResult<ToolSet, ZapvolContext, never>;
  stepUsages: StepUsageData[];
}

/**
 * Agent turn 的不变编排:inputs → compaction → 启流。
 *
 * 这是 main / subagent / team-member 三类 turn 共享的 kernel —— 它们的差异(skill 是否激活、
 * stream 怎么消费、prepareStep 是否要叠 RT 事件)由各自的 consumer 处理,本函数不关心。
 *
 * 一次调用 = 一次 `agent.stream(...)`,内部由 ToolLoopAgent 的 step 循环驱动多次 LLM 往返。
 * 一个 DB 层的 turn(user/assistant 消息对)通常由一次本函数调用覆盖,断点续传等场景下同一 turn
 * 可能跨多次调用。
 *
 * 函数 return 时,raw stream 尚未被消费 —— 调用方拿到 handle 后自行驱动消费;
 * `stepUsages` 是 caller 共享的可变数组,onStepEnd 在消费过程中填充。
 *
 * 编排(数据依赖锁死的顺序):
 * 1. buildAgentInputs —— model + instructions + tools(纯实例化,instructions∥tools 并行)
 * 2. buildCompactionSetup —— 实测预算 → deps → 选引擎 → 渲染 prefix → tool/step compactor
 * 3. saveBudgetSnapshot —— admin 观测快照(fire-and-forget,server-only)
 * 4. new ToolLoopAgent + agent.stream —— 装配并启流
 *
 * 入参的 `messages` 应该是 caller 已经完成了所有"轮次外预处理"的版本(例如 main 流程的 skill 注入)。
 * agentLoop 只负责压缩与还原,不做任何消息内容层面的语义改写。
 */
export async function runAgentLoop(params: AgentLoopParams): Promise<AgentLoopResult> {
  const { context, config, logger, input, control } = params;
  const log = logger.child({ module: "agent-loop" });

  // 1. Inputs —— model / instructions / tools。
  const inputs = await buildAgentInputs(params);

  // 2. Compaction —— 实测预算 + 接线 + turn 起手消息(度量与 budget 同处)。
  const setup = await buildCompactionSetup(params, inputs, log);

  // 3. Admin 预算快照(fire-and-forget,server-only;隔离路径自动跳过)。
  saveBudgetSnapshot(setup.compactionDeps, params, setup, log);

  // 4. 装 ToolLoopAgent —— 没有"策略决策":model / tools / stop conditions / kind 都由 caller
  //    通过 config + params 决定。
  const toolCount = Object.keys(inputs.tools).length;
  const mcpToolCount = input.mcpTools ? Object.keys(input.mcpTools).length : 0;
  log.info("agent.created", {
    taskId: context.taskId,
    modelId: config.modelId,
    maxSteps: config.maxSteps,
    kind: input.kind ?? "main",
    toolCount,
    coreToolCount: inputs.coreToolCount,
    mcpToolCount,
    toolKeyCount: config.toolKeys.length,
    stopConditions: config.stopConditions.length,
  });

  // 跨 prepareStep / onStepEnd 共享的本步遥测 scratch(必须早于 new ToolLoopAgent —
  // prepareStep 在 agent 构造时绑定)
  const telemetry: StepTelemetryScratch = {};

  // 思考模式:标准化 reasoning setting 负责"开不开 / effort 多大"(provider 按模型映射
  // adaptive/enabled effort)。但 Claude opus-4.7+ 的思考 display 默认 "omitted" —— 思考块存在
  // 但文本为空(即用户反馈的"think 了却没有思考文本")。要拿到可见的思考文本,必须额外通过
  // provider 专属旋钮请求 display:"summarized"(见 @ai-sdk/anthropic 文档)。故开启时补一条
  // call-level providerOptions;关闭时不设,reasoning:"none" 已干净关停。非 anthropic provider
  // 忽略该键,安全。
  const thinkingOn = (config.reasoning ?? "none") !== "none";

  const agent = new ToolLoopAgent<never, ToolSet, ZapvolContext>({
    id: context.taskId,
    model: inputs.model,
    instructions: inputs.instructions,
    tools: inputs.tools,
    stopWhen: config.stopConditions,
    reasoning: config.reasoning ?? "none",
    ...(thinkingOn && {
      providerOptions: { anthropic: { thinking: { type: "adaptive", display: "summarized" } } },
    }),
    prepareStep: createPrepareStep(
      setup.stepCompactor,
      log,
      context.taskId,
      control?.beforeStep,
      setup.instructionsTokens,
      setup.toolsTokens,
      telemetry,
    ),
    runtimeContext: context,
  });
  // 暴露给下游 skill gating(view-skill.tool.ts / user-activation.ts)读取。
  context.toolKeys = [...config.toolKeys];

  const stepUsages: StepUsageData[] = [];

  // stepMs 不是工具粒度:它约束「模型生成 + 该步内所有工具执行」的总耗时(其 abort 也会
  // 传进在跑的工具)。下面 execute / task 的 per-tool 值复用它 —— 语义是「不给这两个长时
  // 工具叠加比步预算更紧的工具级上限」,而非"它们的工具执行时间是 stepMs"。
  const stepTimeoutMs = control?.timeout?.stepMs ?? DEFAULT_STEP_TIMEOUT_MS;

  // 5. 启动 agent stream(modelMessages 已是 Rn 末状态 ≡ 继承 + 新 tail)
  const agentStream = await agent.stream({
    messages: setup.modelMessages,
    abortSignal: control?.abortSignal,
    onStepEnd: createOnStepEnd(stepUsages, telemetry, setup.stepCompactor, log),
    // per-tool 预压钩子:工具完成超阈值即 `compact()` 写 durable store(按 toolCallId),
    // 下一 prepareStep 的 runner 按预算 `findCompactedPart` 读回 —— 不再有内存 Map / 续命。
    onToolExecutionEnd: createOnToolExecutionEnd(setup.compactionDeps, setup.toolCompactor, control?.abortSignal),
    timeout: {
      chunkMs: control?.timeout?.chunkMs ?? DEFAULT_CHUNK_TIMEOUT_MS,
      stepMs: stepTimeoutMs,
      toolMs: control?.timeout?.toolMs ?? DEFAULT_TOOL_TIMEOUT_MS,
      // per-tool 覆盖(`{toolName}Ms`):execute(shell 自管 240s+grace)与 task(嵌套 subagent
      // loop 常达数分钟)是长时工具,不应被 toolMs 全局默认夹断。设成 stepTimeoutMs 即"回落到
      // 步级约束、不叠更紧的工具级上限"(它们本就已受 stepMs 罩着)。想让 subagent 跑超过
      // stepMs,得连 stepMs 一起抬 —— 单抬 taskMs 无效,整步会先被 stepMs abort。
      tools: {
        [`${TOOL_NAME_EXECUTE}Ms`]: stepTimeoutMs,
        [`${TOOL_NAME_TASK}Ms`]: stepTimeoutMs,
      },
    },
  });

  return {
    agentStream,
    stepUsages,
  };
}
