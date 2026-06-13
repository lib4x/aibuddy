import {
  ToolLoopAgent,
  type LanguageModel,
  type PrepareStepFunction,
  type StreamTextResult,
  type ToolLoopAgentOnStepFinishCallback,
  type ToolSet,
} from "ai";

import type { ZapvolMessage } from "@zapvol/common";

import type { Logger } from "../logger";
import {
  createCompactionDeps,
  createCompactionEngine,
  createOnToolCallFinish,
  createToolCompactor,
  estimateTokens,
  type StepCompactor,
} from "./compaction";
import type { ZapvolContext } from "./context";
import { applyCacheControl, createModel } from "./model";
import { promptBuilder } from "./prompt-builder";
import { toolRegistry } from "./tools";
import { type AgentLoopParams, type StepUsageData } from "./types";

/** 默认超时值——业务层未指定时兜底 */
const DEFAULT_CHUNK_TIMEOUT_MS = 120_000;
const DEFAULT_STEP_TIMEOUT_MS = 300_000;

/**
 * Per-tool / tools-mode wire-format overhead 估算。
 *
 * Anthropic 在 `tools[]` 非空时,会注入一段固定的 "tool-use preamble" 到 system 段
 * (告诉模型 tool calling 的协议),且每个 tool schema 用比 raw JSON 远更冗长的格式
 * (含 type / properties / required / description 多重 wrapper)。实测靠 count_tokens
 * 反推:
 *   - TOOLS_MODE_BASE_OVERHEAD: tools 数组非空时的一次性 preamble
 *   - TOOL_WIRE_FRAMING_TOKENS: 每个 tool 信封(name 之外的字段 wrapper)
 *   - TOOL_SCHEMA_WIRE_MULTIPLIER: jsonSchema 真实占位是 JSON.stringify 的倍数
 *
 * 回归保护见 `utils/__tests__/token-utils.real-data.test.ts`。
 */
const TOOLS_MODE_BASE_OVERHEAD = 200;
const TOOL_WIRE_FRAMING_TOKENS = 50;
const TOOL_SCHEMA_WIRE_MULTIPLIER = 2.0;

/** Tool schema 取不到 jsonSchema 时的兜底 token 数(保守偏高,避免 W_eff 高估)。*/
const TOOL_SCHEMA_FALLBACK_TOKENS = 500;

/**
 * 估算 ToolSet 序列化后真实占用的 token 数 —— 给 `computeBudget` 用,准确算 W_eff。
 *
 * 走 AI SDK `Schema<T>.jsonSchema`(真实 wire-format JSON Schema)而不是 `JSON.stringify(tool)`
 * (后者丢 execute fn + 序列化 Zod 实例的不透明 `_def` 结构,与 wire format 偏差几十 K)。
 *
 * `Schema.jsonSchema` 可能是 `JSONSchema7 | PromiseLike<JSONSchema7>`(lazy schemas),
 * 一律 await。任一工具 schema 解析失败走兜底,不阻断整体估算。
 */
async function estimateToolsTokens(tools: ToolSet, log: Logger): Promise<number> {
  const entries = Object.entries(tools);
  if (entries.length === 0) return 0;
  // 非空 tools[] 触发 Anthropic 注入 tool-use preamble,一次性开销
  let total = TOOLS_MODE_BASE_OVERHEAD;
  for (const [name, tool] of entries) {
    total += estimateTokens(name) + TOOL_WIRE_FRAMING_TOKENS;
    const description = (tool as { description?: unknown }).description;
    if (typeof description === "string") {
      total += estimateTokens(description);
    }
    try {
      const schemaWrapper = (tool as { inputSchema?: { jsonSchema?: unknown | PromiseLike<unknown> } }).inputSchema;
      const jsonSchema = await schemaWrapper?.jsonSchema;
      if (jsonSchema !== undefined && jsonSchema !== null) {
        total += Math.ceil(estimateTokens(JSON.stringify(jsonSchema)) * TOOL_SCHEMA_WIRE_MULTIPLIER);
      } else {
        total += TOOL_SCHEMA_FALLBACK_TOKENS;
      }
    } catch (err) {
      log.warn("compaction.tool_schema_tokenize_failed", { toolName: name, err });
      total += TOOL_SCHEMA_FALLBACK_TOKENS;
    }
  }
  return total;
}

/**
 * 构建 `agent.stream` 的 prepareStep 回调。
 *
 * 流水线：tool compact / turn replace / drop → 在稳定的压缩前缀上放 cache 断点 → 在 cache control
 * 之后追加 reminders（瞬态，必须在断点外）
 * → 通过 `activeTools` 收窄 MCP 工具面。
 *
 * `stablePrefixEnd` 是压缩器给出的 byte-identical 前缀中点——替代 `applyCacheControl`
 * 默认的 length/2 任意切分。
 */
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

    const { messages: compactedMessages, stablePrefixEnd } = await stepCompactor.apply(stepMessages);

    // 本步 prepare-time 压缩省下的 token(pre − post 估算)—— 遥测信号,衡量压缩 ROI。
    telemetry.compactionSavedTokens = Math.max(0, estimateTokens(stepMessages) - estimateTokens(compactedMessages));

    // 当前路径下 stablePrefixEnd 恒为 -1(没有 turn-replace 形成的稳定前缀);
    // applyCacheControl 在 -1 时走默认 length/2 切分,行为正确。
    const preparedMessages = applyCacheControl(compactedMessages, model as LanguageModel, {
      extraBreakpointAt: stablePrefixEnd,
      priorExtraBreakpointAt: -1,
      stepIndex: steps.length,
      logger: log,
      logContext: { taskId, step: steps.length },
    });

    // Reminders 作为额外的 user-role message 追加在 cache control 之后(瞬态, 必须在断点外)。
    // AI SDK 的 anthropic adapter 会把它和前序同 role 消息合并(mergeConsecutiveSameRole),
    // 最终模型看到的是单条 user message:
    // [...tool_result blocks, <task_reminder> text block]。
    //
    // 不再加 `[system directive ...]` 前缀:这种字面量会触发 Claude 训练里"疑似 prompt injection" 的反射弧。
    // `<task_reminder>` 是应用协议(在三大 system prompt 里声明),模型从指令里学到它的权威性,
    // 不依赖 Anthropic 训练里的 system 通道权重。
    //
    // **one-shot 语义**:reminder 是瞬态通知,推入本步 messages 后立即 clear 掉。
    // 不 clear 会导致跨步累积(K_RECENT 降级 fired 一次后,后续每步都重复 push 同一条),
    // 既污染预算又破坏字节相等(cache breakpoint 后区段每步内容不同 → cache 失效)。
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
  context: ZapvolContext,
  stepUsages: StepUsageData[],
  log: Logger,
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
 * 用于构建 xx 的 消息
 * @param params
 */
export function buildKickoffMessage(params: { id: string; text: string }): ZapvolMessage {
  return {
    id: params.id,
    role: "user",
    parts: [{ type: "text", text: params.text }],
    metadata: {
      createdAt: Date.now(),
      useMicrophone: false,
    },
  };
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
  //
  // estimateTokens(tools) 直接走 JSON.stringify 是错的:`tool.execute` 是函数(丢弃),
  // `tool.inputSchema` 是 AI SDK `Schema<T>` wrapper(包含 Zod 实例的不透明 `_def`),
  // 序列化后大小与真实 wire format 偏差几十 K。走 `Schema.jsonSchema` 取真实 JSON Schema。
  const systemTokens = estimateTokens(instructions);
  const toolsTokens = await estimateToolsTokens(tools, log);

  // 2. logger 传 parent（不是 log child）—— compaction 子模块各自 .child({ module: "step-compactor" | ... })，
  // 给 parent 才能让它们的标签平级，而不是嵌套成 "agent-loop/step-compactor"。
  const compactionDeps = createCompactionDeps({
    taskId: context.taskId,
    sandbox: context.sandbox,
    // 压缩/记忆模型不透传主模型的 BYOK providerKey —— 它可能是另一个 provider
    // （e.g. 主模型 deepseek BYOK，compactionModelId = xai/grok-4.3），透传会把
    // 该 modelId 发到 key 的 baseURL 上（grok-4.3 → api.deepseek.com → 400）。
    // 走 gateway，和 memory-worker / compaction-fold-worker 保持一致。
    createModel: (modelId: string) => createModel(modelId),
    contextWindow: config.contextWindow,
    compactionModelId: config.compactionModelId,
    compactionFallbackModelId: config.compactionFallbackModelId,
    logger,
    // K_RECENT 软警告通过此回调通知 agent 主动收尾(forward-looking 行为信号);
    // 硬降级不通知 —— 替换结果已在 prefix 的 RunSummary 里。
    addReminder: (text) => context.addReminder(text),
    // Tool dedupe —— 按 toolName 查 config.resourceKey,工具自己声明 dedup 语义。
    // ServerToolConfig 可能是工具组(filesystem 含 read_file/ls/...),钩子内部按 toolName 分发。
    resourceKeyOf: (toolName, input) => toolRegistry.getConfigByName(toolName)?.resourceKey?.(toolName, input) ?? null,
    // 实测 W_system / W_tools —— computeBudget 读 deps,opts 不传时走真实值
    systemTokens,
    toolsTokens,
    // Decision-log repos —— 主 agent 在 composition root 把它们挂到 context.toolDeps
    // （task-orchestrator / desktop handler）。从 context 取回,否则 buildTurnInput
    // 拿不到 compactionRepo、in-loop tool-compaction audit 也写不进库。
    // 隔离路径(subagent / chat / benchmark / 单测)这两项为 undefined —— buildTurnInput
    // 据此降级为无 decision context,audit 直接 no-op。
    compactionRepo: context.toolDeps.compactionRepo,
    toolCompactionRepo: context.toolDeps.toolCompactionRepo,
  });

  log.info("compaction.budget_inputs_measured", {
    taskId: context.taskId,
    systemTokens,
    toolsTokens,
    contextWindow: config.contextWindow,
  });

  // 2. 选定压缩引擎(一处按 flag:v1 decision-log / v2 CC 对齐),loop 只认接口。
  const compactionEngine = createCompactionEngine(compactionDeps);

  // Turn 起手消息准备 —— prefix(具体形态由引擎决定:
  // v1 = decision context + R_{n-1} raw + tail;v2 = 最后一条 boundary 之后的消息)。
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
    onStepFinish: createOnStepFinish(context, stepUsages, log, telemetry),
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
