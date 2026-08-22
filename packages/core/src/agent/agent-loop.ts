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

import {
  AgentStateKey,
  DataPartEvent,
  TOOL_NAME_EXECUTE,
  TOOL_NAME_TASK,
  withDeadline,
  type LoadoutTool,
  type ModelRef,
} from "@aibuddy/common";

import { getLogger } from "@aibuddy/logger";
import type { TaskBudgetRepository } from "../repositories/task-budget-repository";
import {
  COMPACTION_SUMMARIZE_TIMEOUT_MS,
  createCompactionDeps,
  createCompactionEngine,
  estimateTokens,
  type CompactionDeps,
  type CompactionEngine,
  type StepCompactor,
} from "@aibuddy/compaction";
import { type BudgetPolicy } from "@aibuddy/compaction";
import type { RuntimeContext } from "./context";
import type { ToolContext } from "@aibuddy/tool";
import { instructionsBuilder } from "./instructions-builder";
import { createCompactionModelFactory, createModel, markPrefixCacheBoundary, usesAnthropicProtocol } from "@aibuddy/ai";
import { aiTelemetry } from "@aibuddy/ai";
import { applyNativeDeferral } from "./tool-defer";
import { referencedDeferredToolNames } from "@aibuddy/tool";
import { toolRegistry } from "./tools";
import type { ToolBuildDeps } from "@aibuddy/tool";
import {
  type AgentLoopParams,
  type AgentToolServices,
  type ReasoningEffort,
  type RuntimeConfig,
  type RuntimeControl,
  type StepUsageData,
} from "./types";

const log = getLogger("agent-loop");

/** 默认超时值——业务层未指定时兜底 */
const DEFAULT_CHUNK_TIMEOUT_MS = 120_000;
/** 步内**工作**墙钟预算(模型生成 + 工具执行)。真正下发给 SDK 的 stepMs = 本值 + 压缩津贴
 *  (COMPACTION_SUMMARIZE_TIMEOUT_MS),见 `buildStreamTimeouts`:压缩跑在 prepareStep 里、在 stepMs
 *  arm 之后且不可重置地吃这个时钟,不留津贴就会挤占 execute/task 豁免本应拿到的整段工作预算。 */
const DEFAULT_STEP_WORK_TIMEOUT_MS = 300_000;
/** 单个工具 execute() 的墙钟耗时上限(v7 `toolMs`)——从工具开始跑算起,不含模型生成。
 *  给无自管超时的工具(filesystem / 搜索 / mcp)兜底:卡死时比 stepMs 提前失败、让模型
 *  更快拿到 tool-error。注意是协作式 —— SDK 把它变成 AbortSignal.timeout 传给工具,
 *  工具需自己响应 abortSignal 才真停(shell / fetch / browser 都 honors)。execute / task 例外见下。 */
const DEFAULT_TOOL_TIMEOUT_MS = 120_000;
/** Agent 组装(prompt + tools 构建)的墙钟上限。两路都会 await skill 元数据(view-skill 的 prompt /
 *  createTools → SkillStorage R2/FS 读),非纯内存;R2 卡住会无限拖住 turn setup —— 给兜底时钟。 */
const AGENT_SETUP_TIMEOUT_MS = 30_000;

/**
 * 本步从 prepareStep 捎带到 onStepEnd 的交接缓冲。
 *
 * prepareStep 侧算出的字段(预测 input tokens / 起点时间戳 / 压缩省量 / reminder / 活跃工具数)写入;
 * onStepEnd 读回,和自己拿到的 Anthropic 实测 usage 拼成一条 StepUsageData。用完即清(每步一份)。
 *
 * 单一所有者(agentLoop 闭包),不落库、不进 RuntimeContext schema —— 只是跨回调的中转站,不是遥测系统本身。
 */
interface StepCarry {
  /**
   * 本步 admin 预测(实测锚 + 增量)。prepareStep 从引擎 `stepCompactor.predictedTokens` 取(单一来源);
   * 引擎无锚(v1 每轮首步)返回 null → 回落到 message 全量 char 估。onStepEnd 读它拼进 StepUsageData。
   */
  predictedTokens?: number;
  /** epoch ms at prepareStep entry — onStepEnd reads it to derive durationMs. */
  stepStartedAt?: number;
  /** Tools active this step after MCP narrowing (undefined ⇒ no narrowing). */
  activeToolCount?: number;
  /** Post-compaction size (reduce landing) of this step's prepare-time message compaction —
   *  set only when a reduce fired. Pre-compaction size reuses `predictedTokens`; `saved`
   *  (= predicted − compacted) is derived on read, not stored. */
  compactedTokens?: number;
  /** Whether a reminder was injected this step. */
  reminderFired?: boolean;
}

/** debug 日志用:把一条 ModelMessage 压成 role + 逐 part 摘要(text 取前缀预览 + 字符数,
 *  tool-call/tool-result 记名字与体量),不 dump 原始大字符串。 */
function summarizeMessageForLog(message: ModelMessage): {
  role: string;
  parts: Array<Record<string, unknown>>;
} {
  const { role, content } = message;

  if (typeof content === "string") {
    return { role, parts: [{ type: "text", chars: content.length, preview: content.slice(0, 200) }] };
  }

  const parts = content.map((part): Record<string, unknown> => {
    switch (part.type) {
      case "text":
        return { type: "text", chars: part.text.length, preview: part.text.slice(0, 200) };
      case "reasoning":
        return { type: "reasoning", chars: part.text.length, preview: part.text.slice(0, 200) };
      case "tool-call":
        return { type: "tool-call", toolName: part.toolName, toolCallId: part.toolCallId };
      case "tool-result":
        return { type: "tool-result", toolName: part.toolName, toolCallId: part.toolCallId };
      default:
        return { type: part.type };
    }
  });

  return { role, parts };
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
  taskId: string,
  beforeStep: (() => Promise<void> | void) | undefined,
  policy: BudgetPolicy,
  carry: StepCarry,
): PrepareStepFunction<ToolSet, RuntimeContext> {
  return async ({ messages: stepMessages, steps, model, runtimeContext: ctx }) => {
    // 本步起点掐表 —— onStepEnd 据此算 durationMs(纯遥测,不影响流程)。
    carry.stepStartedAt = Date.now();

    // Caller-provided side-effect hook (team-member 注入身份 / 邮件 / 任务,主流程不用)。
    if (beforeStep) await beforeStep();

    const {
      messages: compactedMessages,
      savedTokens,
      compactedTokens,
    } = await stepCompactor.apply(
      stepMessages,
      steps.length, // 本步步序(0-based)→ 盖进快照的 StepAddress,与 task_step_info.stepIndex 同源
      // UI keepalive:**仅当本步真的进入 reduce(过了防抖门槛)时**由引擎回调触发 —— 压缩就发生在这个 await 里,
      // 可能慢(floor 的 summarize LLM 调用),期间没有 chunk 流向客户端(chunkMs 此刻尚未 arm,连接由传输层
      // withSseKeepalive 兜住)。发一个瞬态 COMPACTING 进度,让 operator 看到"正在压缩上下文"而非以为卡死;
      // 下一步模型产出的 start-step → EXECUTING 会自然覆盖它。不落库、不进 model context。
      () => ctx.writeTransient(DataPartEvent.AGENT_STATE, { text: AgentStateKey.COMPACTING, type: "progress" }),
    );
    // 本步是否**新**触发压缩 —— savedTokens>0 才算(排除 v3 每步 replay 的持续套用)。存压缩后落点 compacted 供
    // onStepEnd 落库(admin 面板据此派生"压缩次数 / 省量 / 有效输入误差";压缩前尺寸复用 predictedTokens),
    // 并在此打一条 loop 级触发日志(两个引擎统一)。
    carry.compactedTokens = compactedTokens ?? undefined;
    if (savedTokens > 0) {
      log.info("compaction.step_fired", { taskId, step: steps.length, savedTokens });
    }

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
    carry.reminderFired = ctx.reminders.size > 0;
    if (ctx.reminders.size > 0) {
      preparedMessages.push({
        role: "user",
        content: ctx.getRemindersText(),
      });
      // One-shot reminders (`once:` keyed, e.g. an advance-refused note a tool set last step):
      // injected exactly once above, then dropped so they don't repeat on later steps.
      for (const key of [...ctx.reminders.keys()]) {
        if (key.startsWith("once:")) ctx.clearReminder(key);
      }
    }

    const pool = ctx.toolDiscovery;
    // Seed the discovery pool from history so `activeTools` never shrinks below what the sent messages
    // reference (cross-turn correctness: prior-turn tool_use of a now-reset deferred tool). Idempotent
    // + monotonic — mid-turn it finds nothing new (the model can only call already-discovered tools),
    // so it only fires at a turn boundary and adds no extra cache churn.
    if (pool?.active) pool.discover(referencedDeferredToolNames(preparedMessages, pool));
    const activeTools = pool?.active ? pool.getActiveToolNames() : undefined;
    carry.activeToolCount = activeTools?.length;

    // 算"本步预测 input tokens" —— **单一来源**是引擎的 `predictedTokens`(实测锚 + 增量估):第二步起误差只剩
    // 增量那一截,不再每步把整段历史全量重估、误差随长度累积。v3 跨 turn 从持久 meta:anchor 种入,故每轮首步也锚
    // 在上一轮真实用量上(修掉"问题澄清后下一轮首步大误差"的漏洞);v1 尚无跨 turn 种入,首步 `predictedTokens`
    // 返回 null → 回落到固定开销(instructions + tools)+ messages 全量估(reminders 已 push 进 preparedMessages,
    // estimateTokens 自动覆盖)。写到交接缓冲给 onStepEnd 跟 Anthropic 实测对比(admin steps 面板据此算 err%)。
    carry.predictedTokens =
      stepCompactor.predictedTokens ??
      policy.overhead.instructionsTokens + policy.overhead.toolsTokens + estimateTokens(preparedMessages);

    // Debug:压缩后喂给模型的完整 message 序列 —— 逐条 role + 内容摘要,便于核对压缩 ROI /
    // 断点位置 / reminder 是否落在缓存前缀之外。仅 debug 级别,由 logger 自身的 level 门控是否产出。
    log.debug("stream.step_messages_prepared", {
      taskId,
      step: steps.length,
      messageCount: preparedMessages.length,
      predictedTokens: carry.predictedTokens,
      compactedTokens: carry.compactedTokens,
      reminderFired: carry.reminderFired,
      messages: preparedMessages.map(summarizeMessageForLog),
    });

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
  carry: StepCarry,
  stepCompactor: StepCompactor,
  taskId: string,
): GenerateTextOnStepEndCallback {
  let stepCounter = 0;
  return (step) => {
    if (step.usage) {
      // 剥掉 provider 的 raw blob —— 没人读,不必留到 turn 末 flush;usage 其余字段保留。
      const { raw: _raw, ...u } = step.usage;

      // 真实 usage 立锚(含实测 output),本步工具结果的 char 估作为**下一步的增量**,喂回 step compactor:
      // 下一步 `predictedTokens` = 真实锚 + 只估这截增量(v3 私有全空间 state;v1 共享 CompactionState 的 turn 内校准)。
      // output 是实测的(在 usage 里),不用估。跨 turn 真实锚的**持久化**不在这做 —— 见 saveTurnAnchor
      // (消息落库后才写,in-loop 写会因 turn 未持久而失效)。冷 / 断连(input 缺失)时 observeUsage 内部不更新锚。
      const increment = estimateTokens(step.toolResults ?? []);
      stepCompactor.observeUsage(u, increment);
      const predicted = carry.predictedTokens;
      const toolNames = step.toolCalls?.map((c) => c.toolName) ?? [];
      const warnings = step.warnings?.length
        ? step.warnings.map((w) => ("message" in w && w.message ? w.message : w.type))
        : undefined;

      stepUsages.push({
        stepIndex: stepCounter,
        usage: u,
        finishReason: step.finishReason || "unknown",
        model: step.response?.modelId,
        startedAt: carry.stepStartedAt,
        durationMs: carry.stepStartedAt != null ? Date.now() - carry.stepStartedAt : undefined,
        predictedTokens: predicted,
        cacheReadTokens: u.inputTokenDetails?.cacheReadTokens,
        cacheCreationTokens: u.inputTokenDetails?.cacheWriteTokens,
        activeToolCount: carry.activeToolCount,
        toolCallCount: toolNames.length,
        toolNames,
        // 本步工具结果的 char 估 —— 即上面喂给下一步预测的 `increment`,单独落库供观测。
        toolResultTokensEst: increment,
        compactedTokens: carry.compactedTokens,
        reminderFired: carry.reminderFired ?? false,
        warnings,
        responseId: step.response?.id,
      });

      // reasoning/output 遥测 —— 观测锚(totalTokens)里被忽略的 reasoning 缺口(F−S),看是否值得将来减掉。
      log.debug("stream.step_usage", {
        taskId,
        step: stepCounter,
        predictedTokens: predicted,
        inputTokens: u.inputTokens,
        outputTokens: u.outputTokens,
        reasoningTokens: u.outputTokenDetails?.reasoningTokens,
        totalTokens: u.totalTokens,
      });

      // 清空交接缓冲,防止下一步无 prepareStep 调用(SDK 边界)时读到陈旧值。
      carry.predictedTokens = undefined;
      carry.stepStartedAt = undefined;
      carry.activeToolCount = undefined;
      carry.compactedTokens = undefined;
      carry.reminderFired = undefined;
    }
    stepCounter++;
  };
}

/** `buildAgentInputs` 的产物:喂给 `new ToolLoopAgent` 的 model / instructions / toolset + 日志用的 core 工具数。 */
interface AgentInputs {
  model: LanguageModel;
  instructions: Instructions;
  tools: ToolSet;
}

/**
 * 实例化 agent 的调用输入(model / instructions / tools)。
 *
 * `instructions` 与 `tools` 互不依赖(前者只需 model、后者只需 context),并行构建省一次串行往返
 * —— instructionsBuilder.build 在大 tier 上不便宜。
 *
 * 纯实例化:不做 token 度量、不碰压缩。度量挪到 `buildCompactionSetup`(其唯一消费者 computeBudget 同处),
 * 避免"度量和喂给 agent 的 artifact 不同源"的漂移。
 */
async function buildAgentInputs(params: AgentLoopParams): Promise<AgentInputs> {
  const { context, config, input, control, compactionRepos, toolServices } = params;
  const { mcpTools, instructions: constitution, memory } = input;

  const model = createModel(config.model.id, config.providerKey);
  // 工具构造期依赖:从 params.toolServices(注入服务)+ toolCompactionRepo(gate view_tool_call)+ 构造期身份
  // (userId / toolKeys / sandbox…)组装。工具的 createTools/prompt 只认这个 deps,不碰 context;运行时状态由 execute 从 options.context 拿。
  // Provider-key-aware model factory for tool-side side-queries (recall_memory picks its own cheap
  // model id from it). Built once; instantiates a model lazily only when a tool actually calls it.
  const createSideModel = createCompactionModelFactory({ providerKeys: config.compactionProviderKeys });
  const deps: ToolBuildDeps & AgentToolServices = {
    ...toolServices,
    toolCompactionRepo: compactionRepos?.toolCompactionRepo,
    userId: context.userId,
    toolKeys: config.toolKeys,
    sandbox: context.sandbox,
    toolDiscovery: context.toolDiscovery,
    teamRole: context.team ? (context.team.memberId ? "member" : "lead") : undefined,
    createSideModel,
  };
  // 两路都会 await skill 元数据(SkillStorage R2/FS), —— 整体套 withDeadline:R2 卡死时 turn setup 有兜底时钟,
  // 并响应用户 Stop / parent abort。全需 → fail-fast(任一失败即整体失败)。
  const [instructions, coreTools] = await withDeadline(
    [
      instructionsBuilder.build(
        { context, toolKeys: config.toolKeys, memory, instructions: constitution, deps },
        model,
      ),
      toolRegistry.buildToolSet(config.toolKeys, deps),
    ],
    { ms: AGENT_SETUP_TIMEOUT_MS, signal: control?.abortSignal, label: "agent-setup" },
  );
  const baseTools = mcpTools ? { ...coreTools, ...mcpTools } : coreTools;
  // Native tool-search path (set at setup for capable providers): flag deferred MCP tools with
  // `deferLoading` and inject the provider's server-executed search tool. Absent → tools unchanged
  // (activeTools fallback narrows via prepareStep's `activeTools`, or no deferral at all).
  const tools = context.nativeDeferral ? applyNativeDeferral(baseTools, context.nativeDeferral) : baseTools;

  return { model, instructions, tools };
}

/**
 * 组装 engine-agnostic 的 `CompactionDeps`(存储 / 模型工厂 / 窗口)。
 *
 * 两个站点共用:agent-loop 的 in-loop step 压缩(**读**路径)+ task-orchestrator 的 turn-end 锚写入(**写**路径)。
 * 全部字段从同一个 `config` + `context` 派生,天然消除两处手抄漂移。
 *
 * logger 不再穿线:compaction 子模块各自经 `getLogger("module")` 从 ambient 自取,traceId/userId
 * 仍由平台 logger 的 ALS 在 emit 时注入(与穿线时行为一致)。
 */
export function buildCompactionDeps(config: RuntimeConfig, context: RuntimeContext): CompactionDeps {
  return createCompactionDeps({
    taskId: context.taskId,
    // 是否 BYOK 由独立布尔表达(与 memory job 一致);归属用的 userId 由 orchestrator 自持,不经压缩 deps 透传。
    useUserKey: Boolean(config.compactionProviderKeys),
    sandbox: context.sandbox,
    createModel: createCompactionModelFactory({ providerKeys: config.compactionProviderKeys }),
    contextWindow: config.model.contextWindow,
    compactionModel: config.compactionModel,
    // 组合根在此把具体 registry 注入为 ToolHookProvider —— compaction 只认接口。
    toolHooks: toolRegistry,
  });
}

/** `buildCompactionSetup` 的产物:自持完整生命周期的引擎 + 它渲染出的 turn 起手消息。 */
interface CompactionSetup {
  engine: CompactionEngine;
  modelMessages: ModelMessage[];
}

/**
 * 压缩接线 + turn 起手消息渲染 —— 现在只是"建引擎 + 让引擎起手"。
 *
 * 引擎自持完整 in-loop 生命周期:`buildTurnInput` 内部实测 overhead(**本轮真正喂给 agent 的** instructions /
 * tools)、算预算、渲染 prefix,并设定内部 state;度量与 budget 同处,杜绝跨层传旧值的漂移。之后
 * `engine.budgetPolicy` / `createStepCompactor` / `onToolExecutionEnd` 均可用。
 *
 * 引擎函数局部、随 `runAgentLoop` return 出作用域即可 GC —— 它不引用 stream / runResult。turn 末收尾不在引擎上,
 * 见 `saveTurnAnchor`(caller 消息落库后调,写跨 turn 真实锚)。
 */
async function buildCompactionSetup(params: AgentLoopParams, inputs: AgentInputs): Promise<CompactionSetup> {
  const { context, config, input } = params;

  const compactionDeps = buildCompactionDeps(config, context);

  // Compaction repos —— 由 caller 经 params 注入(NOT context)。隔离路径(subagent / chat / benchmark / 单测)
  // 不传 → 降级(snapshot 走内存)。
  const injectedRepos = params.compactionRepos;
  // 构造期传入本轮 prompt —— 引擎在此实测 overhead + 算预算(实测值优先,不走默认兜底 —— 大 tier system+tools 可达
  // 30-60K),故工厂是 async;之后 budgetPolicy / createStepCompactor 即可用。
  const engine = await createCompactionEngine(
    compactionDeps,
    { instructions: inputs.instructions, tools: inputs.tools },
    params.assistantId,
    {
      toolCompactionRepo: injectedRepos?.toolCompactionRepo,
      snapshotRepo: injectedRepos?.snapshotRepo,
    },
  );

  // Turn 起手 —— 把存储历史渲染成 prefix:[user: Task Context] + [raw 窗口] + [tail]
  // (rolling 渲染一条累计摘要,v3 渲染 unified-checkpoint + replay 后的 working-set)。
  const modelMessages = await engine.buildTurnInput(input.messages);

  const { instructionsTokens, toolsTokens } = engine.budgetPolicy.overhead;
  log.info("compaction.budget_measured", {
    taskId: context.taskId,
    instructionsTokens,
    toolsTokens,
    contextWindow: config.model.contextWindow,
  });
  log.info("stream.messages_prepared", {
    taskId: context.taskId,
    inputMessages: input.messages.length,
    modelMessages: modelMessages.length,
  });

  return { engine, modelMessages };
}

/**
 * Append-on-change 的 compaction-budget 快照,给 admin 画"触发线 vs 每步 input tokens"。
 *
 * Server-only:repo 在 desktop / 隔离路径(subagent / chat / benchmark)为 undefined → 跳过。
 * 纯观测副作用,fire-and-forget —— 绝不阻塞 turn,故从 runAgentLoop 读路径里抽出来单列。
 */
/**
 * 把组装后的 instructions 拍平回纯文本 —— `createCachedInstructions` 可能已将其包成 system message
 * 或 message 数组(带 cache_control marker),但 admin 快照要存的是原文。system content 恒为 string;
 * 数组按段拼接(与 instructionsBuilder 内部的段分隔符一致)。
 */
function flattenInstructions(instructions: Instructions): string {
  if (typeof instructions === "string") return instructions;
  if (Array.isArray(instructions)) return instructions.map((m) => m.content).join("\n\n---\n\n");
  return instructions.content;
}

/**
 * 抽出本轮工具的最终定义(名字 + 描述 + 输入 JSON Schema)供 admin loadout 展示 —— 就是发给模型那份。
 * schema 走 AI SDK `tool.inputSchema.jsonSchema`(wire-format,可能是 Promise,一律 await),与
 * `estimateToolsTokens`(token-utils)取数同源;任一工具解析失败 → schema 记 null,不阻断整体。
 */
async function buildLoadoutTools(tools: ToolSet): Promise<LoadoutTool[]> {
  const out: LoadoutTool[] = [];
  for (const [name, tool] of Object.entries(tools)) {
    const rawDescription = (tool as { description?: unknown }).description;
    const description = typeof rawDescription === "string" ? rawDescription : null;
    let inputSchema: unknown = null;
    try {
      const wrapper = (tool as { inputSchema?: { jsonSchema?: unknown | PromiseLike<unknown> } }).inputSchema;
      inputSchema = (await wrapper?.jsonSchema) ?? null;
    } catch {
      inputSchema = null;
    }
    out.push({ name, description, inputSchema });
  }
  return out;
}

function saveBudgetSnapshot(
  repo: TaskBudgetRepository | undefined,
  snapshot: { taskId: string; model: ModelRef; policy: BudgetPolicy; instructions: Instructions; tools: ToolSet },
): void {
  if (!repo) return;
  const { taskId, model, policy, instructions, tools } = snapshot;

  // 内容抽取(flatten instructions + 解析每个 tool 的 jsonSchema)挪到 repo gate 之后,
  // 隔离路径(无 repo)不做无谓工作;整体 fire-and-forget,绝不阻塞 turn。
  void (async () => {
    await repo.saveIfChanged({
      taskId,
      contextWindow: model.contextWindow,
      instructionsTokens: policy.overhead.instructionsTokens,
      toolsTokens: policy.overhead.toolsTokens,
      wEff: policy.wEff,
      trigger: policy.trigger,
      stop: policy.stop,
      modelId: model.id,
      instructions: flattenInstructions(instructions),
      tools: await buildLoadoutTools(tools),
    });
  })().catch((err: unknown) => log.warn("task_budget.snapshot_failed", { taskId, err }));
}

/**
 * ToolLoopAgent 的思考模式选项(`reasoning` + 可选 `providerOptions`)。
 *
 * 标准化 `reasoning` 设置负责"开不开 / effort 多大"(provider 按模型映射 adaptive/enabled effort)。
 * 但 Claude opus-4.7+ 的思考 display 默认 "omitted" —— 思考块存在但文本为空。
 * 要拿到可见的思考文本,必须额外通过 provider 专属旋钮请求 display:"summarized"(见 @ai-sdk/anthropic 文档)。
 * 故开启时补一条 call-level providerOptions。
 *
 * 关闭("none")时如何表达要看目标 provider:Anthropic adapter 把 `reasoning:"none"` 映射成
 * `thinking:{type:"disabled"}`(干净关停);但 OpenAI 兼容 adapter 把 `"none"` 原样当 `reasoning_effort`
 * 透传,而 DeepSeek / Moonshot 等第三方端点的 enum 无 `none`、会 400 拒收。故对非 Anthropic 协议模型,
 * 关闭时**整条 reasoning 都不下发**(不发 reasoning_effort 即取服务端默认 = 不思考),只有 Anthropic 保留
 * 显式 `"none"`。
 */
function buildAgentOptions(config: RuntimeConfig): {
  reasoning?: ReasoningEffort;
  providerOptions?: { anthropic: { thinking: { type: "adaptive"; display: "summarized" } } };
} {
  const reasoning = config.reasoning ?? "none";
  if (reasoning === "none") {
    return usesAnthropicProtocol(config.model.id, config.providerKey) ? { reasoning } : {};
  }
  return {
    reasoning,
    providerOptions: { anthropic: { thinking: { type: "adaptive", display: "summarized" } } },
  };
}

/**
 * `agent.stream` 的分层超时:chunk / step / tool 三级默认 + execute·task 两个长时工具的 per-tool 豁免。
 *
 * stepMs 不是工具粒度:它约束「模型生成 + 该步内所有工具执行」的总耗时(其 abort 也会传进在跑的工具)。
 * execute(shell 自管 240s+grace)与 task(嵌套 subagent loop 常达数分钟)是长时工具,不应被 toolMs
 * 全局默认夹断 —— 把它们的 `{toolName}Ms` 设成 stepMs,即"回落到步级约束、不叠更紧的工具级上限"
 * (它们本就已受 stepMs 罩着)。想让 subagent 跑超过 stepMs,得连 stepMs 一起抬 —— 单抬 taskMs 无效,
 * 整步会先被 stepMs abort。
 *
 * **压缩津贴**:压缩跑在 prepareStep 里,而 SDK 的 stepMs 在 streamStep 顶部、prepareStep **之前** arm,
 * 且整步不可重置(chunkMs 重置**不**连带重置 stepMs —— 两者独立);压缩耗时因此算进 stepMs 却无法退还。
 * 若直接把工作预算当 stepMs 下发,一次接近上限的压缩会把 execute/task 的工作预算吃掉。故 stepMs = 工作预算
 * + 压缩津贴(= COMPACTION_SUMMARIZE_TIMEOUT_MS,压缩自身的 soft-timeout 上限,已封顶)。tools 的
 * `{toolName}Ms` 仍取整份 stepMs(工具级不叠更紧上限,真正的墙钟由步级 stepMs 罩着)。
 */
function buildStreamTimeouts(control: RuntimeControl | undefined) {
  const stepWorkMs = control?.timeout?.stepMs ?? DEFAULT_STEP_WORK_TIMEOUT_MS;
  const stepMs = stepWorkMs + COMPACTION_SUMMARIZE_TIMEOUT_MS;
  return {
    chunkMs: control?.timeout?.chunkMs ?? DEFAULT_CHUNK_TIMEOUT_MS,
    stepMs,
    toolMs: control?.timeout?.toolMs ?? DEFAULT_TOOL_TIMEOUT_MS,
    tools: {
      [`${TOOL_NAME_EXECUTE}Ms`]: stepMs,
      [`${TOOL_NAME_TASK}Ms`]: stepMs,
    },
  };
}

/**
 * agentLoop 的结果——main / subagent / team-member 三类 consumer 共同消费。
 *
 * `agentStream` / `stepUsages`：流式输出，在活动流中消费。返回纯对象,以便调用方释放
 * runResult 引用,让底层 StreamTextResult + stepRunner 被 GC。
 *
 * turn 末收尾不挂在这:caller 另建 engine 调 `finalizeTurn`(它自带 store),把末步 usage 作为数据传入 ——
 * 故不再有 `captureTurnCheckpoint`,也不跨 turn 传 token 锚点(每 turn 由 buildTurnInput 重建 prefix)。
 */
export interface AgentLoopResult {
  agentStream: StreamTextResult<ToolSet, RuntimeContext, never>;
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
  const { context, config, input, control } = params;

  // 1. Inputs —— model / instructions / tools。
  const inputs = await buildAgentInputs(params);

  // 2. Compaction —— 建自持完整生命周期的引擎 + turn 起手消息(引擎内部实测预算)。
  const { engine, modelMessages } = await buildCompactionSetup(params, inputs);
  const budgetPolicy = engine.budgetPolicy;
  const stepCompactor = engine.createStepCompactor();

  // 3. Admin 预算快照(fire-and-forget,server-only;隔离路径自动跳过)。
  saveBudgetSnapshot(params.compactionRepos?.taskBudgetRepo, {
    taskId: params.context.taskId,
    model: params.config.model,
    policy: budgetPolicy,
    // 本轮真正喂给模型的 loadout —— instructions 原文 + 模型可见工具名(含 MCP)。
    instructions: inputs.instructions,
    tools: inputs.tools,
  });

  // 4. 装 ToolLoopAgent —— 没有"策略决策":model / tools / stop conditions / kind 都由 caller 通过 config + params 决定。
  const toolCount = Object.keys(inputs.tools).length;
  const mcpToolCount = input.mcpTools ? Object.keys(input.mcpTools).length : 0;
  log.info("agent.created", {
    taskId: context.taskId,
    modelId: config.model.id,
    maxSteps: config.maxSteps,
    kind: input.kind ?? "main",
    toolCount,
    mcpToolCount,
    toolKeyCount: config.toolKeys.length,
    stopConditions: config.stopConditions.length,
  });

  // prepareStep → onStepEnd 的本步交接缓冲(必须早于 new ToolLoopAgent —
  // prepareStep 在 agent 构造时绑定)
  const carry: StepCarry = {};

  // 每个已注册工具名 → 同一个共享 context(值在此处按 ToolContext 类型校验)。
  const toolsContext: Record<string, ToolContext> = Object.fromEntries(
    Object.keys(inputs.tools).map((name) => [name, context]),
  );

  const agent = new ToolLoopAgent<never, ToolSet, RuntimeContext>({
    id: context.taskId,
    model: inputs.model,
    instructions: inputs.instructions,
    tools: inputs.tools,
    // 运维追踪:整个 agent run(root invoke_agent span + 每步 chat/execute_tool)
    // 归到一个 functionId。prompt/输出全文默认不记(见 aiTelemetry)。
    telemetry: aiTelemetry(`agent.${input.kind ?? "main"}`),
    stopWhen: config.stopConditions,
    prepareStep: createPrepareStep(stepCompactor, context.taskId, control?.beforeStep, budgetPolicy, carry),
    // runtimeContext 只流到 prepareStep / onStepEnd / onToolExecutionEnd(读 reminders / toolDiscovery)。
    runtimeContext: context,
    // ai@7: 工具 execute 的 options.context 取自 toolsContext[toolName],与 runtimeContext 是**两条独立通道**。
    // 全部工具共享同一个 context 对象(RuntimeContext 结构满足 ToolContext);不拷贝 —— plan/advance 覆写
    // ctx.plan、task push subagentRecords 都要被循环其余部分(stopOnComplete 等)读到。
    //
    // cast 说明:SDK 把 toolsContext 的类型绑到工具的第 3 个泛型(context),而 buildToolSet 返回的
    // ToolSet 已把它擦成 any → InferToolSetContext 为空 → 类型上 `toolsContext?: never`。动态构建的
    // 工具集无法在类型层带回每个工具的 ToolContext,故此处 cast;值本身已按 Record<string, ToolContext>
    // 校验过,运行期 SDK 读 toolsContext[toolName] 拿到上面这个 Record(见 execute-tool-call.ts)。
    toolsContext: toolsContext as unknown as never,
    ...buildAgentOptions(config),
  });

  const stepUsages: StepUsageData[] = [];

  // 5. 启动 agent stream(modelMessages 已是 Rn 末状态 ≡ 继承 + 新 tail)
  const agentStream = await agent.stream({
    messages: modelMessages,
    abortSignal: control?.abortSignal,
    onToolExecutionEnd: engine.onToolExecutionEnd(control?.abortSignal),
    onStepEnd: createOnStepEnd(stepUsages, carry, stepCompactor, context.taskId),
    timeout: buildStreamTimeouts(control),
  });

  return {
    agentStream,
    stepUsages,
  };
}
