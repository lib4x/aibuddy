import {
  isToolUIPart,
  ToolLoopAgent,
  type LanguageModel,
  type PrepareStepFunction,
  type StreamTextResult,
  type ToolLoopAgentOnStepFinishCallback,
  type ToolSet,
} from "ai";

import { noopLogger, type Logger } from "../logger";
import {
  buildLoopInput,
  createCompactionDeps,
  createStepRunner,
  createToolPrecompactHook,
  estimateTokens,
  pickInFlightTurnState,
} from "./compaction";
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

/** Per-tool wire-format framing overhead 估算(JSON keys + 分隔符;实测 ~15-25 tokens)。*/
const TOOL_WIRE_FRAMING_TOKENS = 20;

/** Tool schema 取不到 jsonSchema 时的兜底 token 数(保守偏高,避免 W_eff 高估)。*/
const TOOL_SCHEMA_FALLBACK_TOKENS = 500;

type StepRunner = ReturnType<typeof createStepRunner>;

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
  let total = 0;
  for (const [name, tool] of Object.entries(tools)) {
    total += estimateTokens(name) + TOOL_WIRE_FRAMING_TOKENS;
    const description = (tool as { description?: unknown }).description;
    if (typeof description === "string") {
      total += estimateTokens(description);
    }
    try {
      const schemaWrapper = (tool as { inputSchema?: { jsonSchema?: unknown | PromiseLike<unknown> } }).inputSchema;
      const jsonSchema = await schemaWrapper?.jsonSchema;
      if (jsonSchema !== undefined && jsonSchema !== null) {
        total += estimateTokens(JSON.stringify(jsonSchema));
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
function createPrepareStep(
  stepRunner: StepRunner,
  log: Logger,
  taskId: string,
  beforeStep: (() => Promise<void> | void) | undefined,
): PrepareStepFunction<ToolSet> {
  return async ({ messages: stepMessages, steps, model, experimental_context }) => {
    const ctx = experimental_context as ZapvolContext;

    // Caller-provided side-effect hook (team-member 注入身份 / 邮件 / 任务,主流程不用)。
    if (beforeStep) await beforeStep();

    const { messages: compactedMessages, stablePrefixEnd } = await stepRunner.apply(stepMessages);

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
    if (ctx.reminders.length > 0) {
      preparedMessages.push({
        role: "user",
        content: ctx.getRemindersText(),
      });
      ctx.clearReminders();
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
 * 2. 覆盖 `context.prevStepTotalTokens`，让下一步 prepareStep 的 compact() 读到最新尺寸。
 * `totalTokens = inputTokens + outputTokens` 是对"下一步 prompt 尺寸"最接近的代理值
 * ——仅缺尾部 tool-results 段。provider 未报 totalTokens 时跳过覆盖（保留上次有效值，
 * 不要清零）。
 *
 * per-tool LLM 预压不在 onStepFinish 内做 —— 改用 `experimental_onToolCallFinish`(per-tool,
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
        context.prevStepTotalTokens = step.usage.totalTokens;
      }
      // AI SDK 6 把 Anthropic 的 cache_creation/cache_read 归一化进 inputTokenDetails。
      log.debug("stream.step_finished", {
        taskId: context.taskId,
        step: stepCounter,
        inputDetails: step.usage.inputTokenDetails,
        finishReason: step.finishReason,
        inputTokens: step.usage.inputTokens,
        outputTokens: step.usage.outputTokens,
        totalTokens: step.usage.totalTokens,
      });
    }
    stepCounter++;
  };
}

/**
 * Module-level factory for `captureCheckpoint` —— 避免闭包钉住 runAgentLoop 局部。
 *
 * 现在 checkpoint 只承载一件事:`inFlightTurn` —— stepRunner 内存 toolCompactions
 * 序列化形态,跨 stream() 调用续命用(HITL pause / abort+resume / crash 等)。
 *
 * Turn 自然完成 → finalizeTurn 清空 inFlightTurn(toolCompactions 不再需要,
 * 下一轮 buildLoopInput 从 DB CompactionEntry 重建 prefix)。
 */
/** @internal 暴露给单测使用,不属于模块公共 API。 */
export function createCheckpointCapture(
  stepRunner: StepRunner,
  logger: Logger = noopLogger,
  taskId?: string,
): (opts?: { assistantParts?: readonly unknown[] }) => Promise<CompactionCheckpoint> {
  return async (opts) => {
    // Turn 末 promote 所有剩余 pending → applied(若非 HITL pause):
    // - 自然完成 → 全量 promote + 落盘 raw
    // - HITL pause → 跳过 promote;pending 不持久化,resume 后 raw 仍在 messages
    const awaitingHitl = opts?.assistantParts ? hasUnresolvedHitlParts(opts.assistantParts) : false;
    if (!awaitingHitl && opts?.assistantParts) {
      try {
        await stepRunner.promoteAllPending(opts.assistantParts);
      } catch (error) {
        logger.warn("compaction.promote_all_pending_failed", {
          taskId,
          error,
          note: "checkpoint snapshot continues with partial promote; pending raw remains in DB",
        });
      }
    }

    return {
      // inFlightTurn 始终在 capture 时刻 snapshot;finalizeTurn 据 awaitingHitl 决定是否持久化。
      inFlightTurn: {
        toolCompactions: stepRunner.serializedPrecompactMap,
      },
    };
  };
}

/** 本地 HITL 检测 —— 跟 task-service.hasUnresolvedHitl 同语义,独立避免循环依赖。 */
function hasUnresolvedHitlParts(parts: readonly unknown[]): boolean {
  for (const part of parts) {
    if (!isToolUIPart(part as never)) continue;
    if ((part as { state?: string }).state === "input-available") return true;
  }
  return false;
}

/**
 * runAgentLoop 的结果——main / subagent / team-member 三类 consumer 共同消费。
 *
 * 两类关注点：
 * - `agentStream` / `stepUsages`：流式输出，在活动流中消费
 * - `captureCheckpoint()`：三层压缩索引快照，在流完全 drain 之后调用（如 onFinish）。
 * 返回纯对象，以便调用方释放 runResult 引用，让底层 StreamTextResult + stepRunner 被 GC。
 * subagent / team-member 短命无前史，可以忽略该返回；main 必须落库给下一轮还原。
 */
export interface AgentLoopResult {
  agentStream: StreamTextResult<ToolSet, never>;
  stepUsages: StepUsageData[];
  /**
   * 把压缩状态快照成纯对象。
   *
   * 必须在流完全 drain 之后调用。三个索引描述 Rn 的最终压缩态，需由 finalizeTurn 与
   * prevStepTotalTokens 一同落库。下一轮的 buildLoopInput 用它们做 per-turn 前置还原,
   * 使初始态匹配 ZapvolContext.prevStepTotalTokens。
   */
  /**
   * 三层压缩索引快照,且**turn 末**统一 promote 所有剩余 pending → applied(若 assistantParts 提示
   * 非 HITL pause)。是异步:promote 调 toolDataStore.write 落 raw 沙箱。
   *
   * @param opts.assistantParts 最终 assistant 消息的 parts —— 用于 HITL 检测 + raw 输入输出查找。
   * 不传 → 不做 promote,纯快照(单测路径)。
   */
  captureCheckpoint(opts?: { assistantParts?: readonly unknown[] }): Promise<CompactionCheckpoint>;
}

/**
 * Agent turn 的不变编排:checkpoint seed → 三层压缩还原 → 构建 ToolLoopAgent → 启动流。
 *
 * 这是 main / subagent / team-member 三类 turn 共享的 kernel —— 它们的差异(checkpoint 是否落库、
 * skill 是否激活、stream 怎么消费、prepareStep 是否要叠 RT 事件)由各自的 consumer 处理,本函数不关心。
 *
 * 一次调用 = 一次 `agent.stream(...)`,内部由 ToolLoopAgent 的 step 循环驱动多次 LLM 往返。
 * 一个 DB 层的 turn(user/assistant 消息对)通常由一次本函数调用覆盖,断点续传等场景下同一 turn
 * 可能跨多次调用。
 *
 * 函数 return 时,raw stream 尚未被消费 —— 调用方拿到 handle 后自行驱动消费;
 * `stepUsages` 是 caller 共享的可变数组,onStepFinish 在消费过程中填充。
 *
 * 流程:
 * 1. checkpoint seed —— 把上一轮末的 prevStepTotalTokens 播进 ctx
 * 2. buildLoopInput —— 三层压缩决策 + 跨轮次前置还原一体化
 * 3. createStepRunner —— 构建运行时压缩器
 * 4. 装 ToolLoopAgent —— model + sandbox-capability-filtered tools + prompt(由 kind 选段) + prepareStep
 * 5. agent.stream —— 启动;prepareStep 每步用 stepRunner 做工具/阶段/轮次截断 + cache control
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
    checkpoint = EMPTY_COMPACTION_CHECKPOINT,
    logger,
    beforeStep,
  } = params;
  const log = logger.child({ module: "run-agent-loop" });

  // 1. 轮次起点：把 checkpoint 里"上一轮末的上下文 tokens"播进 ctx。
  // onStepFinish 会在每步后覆盖写这个字段，prepareStep 的 compact() 通过
  // compactionDeps.getPrevStepTotalTokens 读到的永远是最新值。
  context.prevStepTotalTokens = checkpoint.prevStepTotalTokens;

  // 2. 先 build model + instructions + tools —— 顺序上挪到 compactionDeps 之前,
  // 为了能实测 W_system / W_tools 并喂给 computeBudget(否则默认 10K+5K 误差很大)。
  const model = createModel(config.modelId, config.providerKey);

  const instructions = await promptRegistry.build(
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

  // 3. logger 传 parent（不是 log child）—— compaction 子模块各自 .child({ module: "step-compactor" | ... })，
  // 给 parent 才能让它们的标签平级，而不是嵌套成 "run-agent-loop/step-compactor"。
  // getPrevStepTotalTokens 闭包惰性读 context.prevStepTotalTokens —— onStepFinish 每步覆盖该字段,
  // 让每次 compact() 见到最新值,且 compaction 模块无需持有 ZapvolContext 引用。
  const compactionDeps = createCompactionDeps({
    taskId: context.taskId,
    sandbox: context.sandbox,
    createModel: (modelId: string) => createModel(modelId, config.providerKey),
    contextWindow: config.contextWindow,
    compactionModelId: config.compactionModelId,
    compactionFallbackModelId: config.compactionFallbackModelId,
    logger,
    getPrevStepTotalTokens: () => context.prevStepTotalTokens,
    // K_RECENT 软警告通过此回调通知 agent 主动收尾(forward-looking 行为信号);
    // 硬降级不通知 —— 替换结果已在 prefix 的 RunSummary 里。
    addReminder: (text) => context.addReminder(text),
    // Tool dedupe —— 按 toolName 查 config.resourceKey,工具自己声明 dedup 语义。
    // ServerToolConfig 可能是工具组(filesystem 含 read_file/ls/...),钩子内部按 toolName 分发。
    resourceKeyOf: (toolName, input) => toolRegistry.getConfigByName(toolName)?.resourceKey?.(toolName, input) ?? null,
    // 实测 W_system / W_tools —— computeBudget 读 deps,opts 不传时走真实值
    systemTokens,
    toolsTokens,
  });

  log.info("compaction.budget_inputs_measured", {
    taskId: context.taskId,
    systemTokens,
    toolsTokens,
    contextWindow: config.contextWindow,
  });

  // 2. Turn 起手消息准备 —— prefix:
  // [system: decision context] + [R_{n-1} raw] + [R_n in-progress]
  // R_{n-2} 及更老完全不进 prefix,agent 走 view_turn 工具取。
  const { modelMessages } = await buildLoopInput(messages, compactionDeps);

  log.info("stream.messages_prepared", {
    taskId: context.taskId,
    inputMessages: messages.length,
    modelMessages: modelMessages.length,
    checkpoint,
  });

  // 3. 创建 step compactor。HITL pause / abort 续命时 checkpoint.inFlightTurn
  // 带回上一次 stream() 末序列化的 precompact map。
  const inFlightTurnState = pickInFlightTurnState(checkpoint);
  const stepRunner = createStepRunner(compactionDeps, inFlightTurnState);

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

  const agent = new ToolLoopAgent({
    id: context.taskId,
    model,
    instructions,
    tools,
    stopWhen: config.stopConditions,
    prepareStep: createPrepareStep(stepRunner, log, context.taskId, beforeStep),
    experimental_context: context,
  });
  // 暴露给下游 skill gating(view-skill.tool.ts / user-activation.ts)读取。
  context.toolKeys = [...config.toolKeys];

  const stepUsages: StepUsageData[] = [];

  // 5. 启动 agent stream(modelMessages 已是 Rn 末状态 ≡ 继承 + 新 tail)
  const agentStream = await agent.stream({
    messages: modelMessages,
    abortSignal,
    onStepFinish: createOnStepFinish(context, stepUsages, log),
    // LLM 预压钩子(per-tool):工具完成即压并写 stepRunner 内存 toolCompactions,
    // 下一 prepareStep 的 Phase R 直接套用。SDK 类型签名未列出此字段,但
    // ToolLoopAgent.stream 内部 `...options` rest pattern 透传给 streamText
    // (`node_modules/ai/dist/index.mjs:8286-8300`),runtime callback 正常调用。
    // 类型层 @ts-expect-error 标注此漏列;若 SDK 升级补全签名,删此行注释即可。
    // @ts-expect-error - experimental_onToolCallFinish 在 AgentStreamParameters 类型上未列,但 runtime 透传到 streamText
    experimental_onToolCallFinish: createToolPrecompactHook(
      compactionDeps,
      stepRunner.toolCompactions, // pendingByCallId(写入目标 + supersession 扫描)
      stepRunner.appliedToolCompactions, // appliedByCallId(幂等检查 + supersession 扫描)
    ),
    timeout: {
      chunkMs: timeout?.chunkMs ?? DEFAULT_CHUNK_TIMEOUT_MS,
      stepMs: timeout?.stepMs ?? DEFAULT_STEP_TIMEOUT_MS,
    },
  });

  return {
    agentStream,
    stepUsages,
    // 走模块级工厂,避免闭包钉住 runAgentLoop 的局部。
    captureCheckpoint: createCheckpointCapture(stepRunner, logger, context.taskId),
  };
}
