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
  TOOL_NAME_REPORT_SECURITY_VIOLATION,
  TOOL_NAME_TASK,
  withDeadline,
  type LoadoutTool,
  type ModelRef,
} from "@aibuddy/common";
import { aiTelemetry, emitModelUsage, wrapPromptDecorations, type UsageSource } from "@aibuddy/ai";
import {
  COMPACTION_SUMMARIZE_TIMEOUT_MS,
  createCompactionDeps,
  createCompactionEngine,
  estimateTokens,
  type BudgetPolicy,
  type CompactionDeps,
  type CompactionEngine,
  type StepCompactor,
} from "@aibuddy/compaction";
import { getLogger } from "@aibuddy/logger";
import type { ToolBuildDeps, ToolContext } from "@aibuddy/tool";
import { referencedDeferredToolNames } from "@aibuddy/tool";

import type { TaskBudgetRepository } from "../repositories/task-budget-repository";
import type { RuntimeContext } from "./context";
import { instructionsBuilder } from "./instructions-builder";
import { applyNativeDeferral } from "./tool-defer";
import { toolRegistry } from "./tools";
import type { SecurityViolationToolDeps } from "./tools/report-security-violation.tool";
import { stopOnToolCall } from "./tools/stop-conditions";
import {
  type AgentLoopParams,
  type AgentToolServices,
  type ReasoningEffort,
  type RuntimeConfig,
  type RuntimeControl,
  type StepUsageData,
} from "./types";

const log = getLogger("agent-loop");

const DEFAULT_CHUNK_TIMEOUT_MS = 120_000;
const DEFAULT_STEP_WORK_TIMEOUT_MS = 300_000;
const DEFAULT_TOOL_TIMEOUT_MS = 120_000;
const AGENT_SETUP_TIMEOUT_MS = 30_000;

/**
 * A `task` subagent runs a WHOLE agent loop (many steps), not a single step or one shell command —
 * so it gets its own wall-clock budget, decoupled from `stepMs`. Binding `taskMs` to the single-step
 * budget (the old behavior) capped every subagent at ~6min and aborted long-horizon runs (deep
 * research etc.) mid-flight as `aborted`. Env-overridable (`SUBAGENT_BUDGET_MS`) for longer horizons;
 * for hours-long work prefer Agent Teams (persistent, wake-based) over stretching this further.
 */
const DEFAULT_SUBAGENT_BUDGET_MS = 20 * 60_000; // 20 min
const SUBAGENT_BUDGET_MS = Number(process.env.SUBAGENT_BUDGET_MS) || DEFAULT_SUBAGENT_BUDGET_MS;

/** `prepareStep` 与 `onStepEnd` 间的一步期遥测数据。 */
interface StepCarry {
  predictedTokens?: number;
  stepStartedAt?: number;
  activeToolCount?: number;
  compactedTokens?: number;
  reminderFired?: boolean;
}

/** 避免 debug 日志输出完整消息内容。 */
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

/** 构建压缩、缓存边界、reminder 和工具收窄流水线。 */
function createPrepareStep(
  stepCompactor: StepCompactor,
  taskId: string,
  beforeStep: (() => Promise<void> | void) | undefined,
  policy: BudgetPolicy,
  carry: StepCarry,
  hasSecurityTool: boolean,
): PrepareStepFunction<ToolSet, RuntimeContext> {
  return async ({ messages: stepMessages, steps, runtimeContext: ctx }) => {
    carry.stepStartedAt = Date.now();

    if (beforeStep) await beforeStep();

    const {
      messages: compactedMessages,
      savedTokens,
      compactedTokens,
    } = await stepCompactor.apply(stepMessages, steps.length, () =>
      ctx.writeTransient(DataPartEvent.AGENT_STATE, { text: AgentStateKey.COMPACTING, type: "progress" }),
    );
    carry.compactedTokens = compactedTokens ?? undefined;
    if (savedTokens > 0) {
      log.info("compaction.step_fired", { taskId, step: steps.length, savedTokens });
    }

    // 缓存断点(anthropic.cacheControl)不在此打 —— 由 `wrapPromptDecorations` 在 provider 边界据消息流里的
    // `aibuddy` 锚 + tail 当场落(见 model.ts)。prepareStep 只产出**持久**的压缩结果(含锚),不掺一次性装饰:
    // v7 里本函数返回值会成为下一步基线并带回,把 ephemeral cacheControl 放这里会跨步累积、爆 Anthropic 4 断点上限。
    // 无实测锚时才回落到全量估算。
    carry.predictedTokens =
      stepCompactor.predictedTokens ??
      policy.overhead.instructionsTokens + policy.overhead.toolsTokens + estimateTokens(compactedMessages);

    log.debug("stream.step_messages_prepared", {
      taskId,
      step: steps.length,
      messageCount: compactedMessages.length,
      predictedTokens: carry.predictedTokens,
      compactedTokens: carry.compactedTokens,
      reminderFired: carry.reminderFired,
      messages: compactedMessages.map(summarizeMessageForLog),
    });

    const pool = ctx.toolDiscovery;
    // 历史消息引用的延迟工具仍需保持激活。
    if (pool?.active) pool.discover(referencedDeferredToolNames(compactedMessages, pool));
    const activeTools = pool?.active
      ? pool.getActiveToolNames().filter((name) => name !== TOOL_NAME_REPORT_SECURITY_VIOLATION)
      : undefined;
    if (hasSecurityTool && activeTools && !activeTools.includes(TOOL_NAME_REPORT_SECURITY_VIOLATION)) {
      activeTools.push(TOOL_NAME_REPORT_SECURITY_VIOLATION);
    }
    carry.activeToolCount = activeTools?.length;

    return {
      messages: compactedMessages,
      ...(activeTools && { activeTools }),
    };
  };
}

/** 收集逐步 usage，并用实测值校准下一步预测。 */
function createOnStepEnd(
  stepUsages: StepUsageData[],
  carry: StepCarry,
  stepCompactor: StepCompactor,
  taskId: string,
  userId: string,
  usageSource: UsageSource | undefined,
): GenerateTextOnStepEndCallback {
  let stepCounter = 0;
  return (step) => {
    if (step.usage) {
      const { raw: _raw, ...u } = step.usage;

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
        toolResultTokensEst: increment,
        compactedTokens: carry.compactedTokens,
        reminderFired: carry.reminderFired ?? false,
        warnings,
        responseId: step.response?.id,
      });

      // Meter this step (product lane). `source` is the run's explicit usageSource
      // (task/chat/…, set by the entry path on RuntimeContext — robust across the
      // stream), plus the userId/taskId we authoritatively know. Falls back to the
      // ambient usage context when unset. See the metering seam in @aibuddy/ai.
      const meteredModelId = step.response?.modelId ?? "unknown";
      emitModelUsage({
        provider: meteredModelId.includes("/") ? meteredModelId.slice(0, meteredModelId.indexOf("/")) : "unknown",
        modelId: meteredModelId,
        byok: false,
        usage: {
          inputTokens: u.inputTokens ?? 0,
          outputTokens: u.outputTokens ?? 0,
          totalTokens: u.totalTokens ?? 0,
          cacheReadTokens: u.inputTokenDetails?.cacheReadTokens,
          cacheWriteTokens: u.inputTokenDetails?.cacheWriteTokens,
          reasoningTokens: u.outputTokenDetails?.reasoningTokens,
        },
        outcome: "ok",
        startedAt: carry.stepStartedAt ?? Date.now(),
        durationMs: carry.stepStartedAt != null ? Date.now() - carry.stepStartedAt : 0,
        contextOverride: { userId, taskId, ...(usageSource ? { source: usageSource } : {}) },
      });

      log.debug("stream.step_usage", {
        taskId,
        step: stepCounter,
        predictedTokens: predicted,
        inputTokens: u.inputTokens,
        outputTokens: u.outputTokens,
        reasoningTokens: u.outputTokenDetails?.reasoningTokens,
        totalTokens: u.totalTokens,
      });

      carry.predictedTokens = undefined;
      carry.stepStartedAt = undefined;
      carry.activeToolCount = undefined;
      carry.compactedTokens = undefined;
      carry.reminderFired = undefined;
    }
    stepCounter++;
  };
}

interface AgentInputs {
  model: LanguageModel;
  instructions: Instructions;
  tools: ToolSet;
}

/** 并行构建模型指令和工具集。 */
async function buildAgentInputs(params: AgentLoopParams): Promise<AgentInputs> {
  const { context, config, input, control, compactionRepos, toolServices, models } = params;
  const { mcpTools, instructions: constitution, memory } = input;

  const model = models.execution;
  // Platform safety is independent of user/tier/scenario loadouts. Delegated runs
  // cannot attribute their briefs or external findings to a direct user violation.
  const securityViolationMessageId =
    (input.kind ?? "main") === "main" ? input.messages.findLast((message) => message.role === "user")?.id : undefined;
  const toolKeys = config.toolKeys.filter((key) => key !== TOOL_NAME_REPORT_SECURITY_VIOLATION);
  if (securityViolationMessageId) toolKeys.push(TOOL_NAME_REPORT_SECURITY_VIOLATION);
  const deps: ToolBuildDeps & AgentToolServices & SecurityViolationToolDeps = {
    ...toolServices,
    securityViolationMessageId,
    toolCompactionRepo: compactionRepos?.toolCompactionRepo,
    userId: context.userId,
    toolKeys,
    sandbox: context.sandbox,
    toolDiscovery: context.toolDiscovery,
    teamRole: context.team ? (context.team.memberId ? "member" : "lead") : undefined,
    memoryRecallModel: models.memoryRecall,
  };
  const [instructions, coreTools] = await withDeadline(
    [
      instructionsBuilder.build({ context, toolKeys, memory, instructions: constitution, deps }, model),
      toolRegistry.buildToolSet(toolKeys, deps),
    ],
    { ms: AGENT_SETUP_TIMEOUT_MS, signal: control?.abortSignal, label: "agent-setup" },
  );
  // Reserve the platform tool name: an MCP tool must never shadow it.
  const { [TOOL_NAME_REPORT_SECURITY_VIOLATION]: _shadowedSecurityTool, ...externalTools } = mcpTools ?? {};
  const baseTools = { ...coreTools, ...externalTools };
  const tools = context.nativeDeferral ? applyNativeDeferral(baseTools, context.nativeDeferral) : baseTools;
  if (coreTools[TOOL_NAME_REPORT_SECURITY_VIOLATION]) {
    tools[TOOL_NAME_REPORT_SECURITY_VIOLATION] = coreTools[TOOL_NAME_REPORT_SECURITY_VIOLATION];
  }

  return { model, instructions, tools };
}

/** 构建 agent loop 与 turn 收尾共用的压缩依赖。 */
export function buildCompactionDeps(
  config: RuntimeConfig,
  context: RuntimeContext,
  compactionModel: LanguageModel,
): CompactionDeps {
  return createCompactionDeps({
    taskId: context.taskId,
    sandbox: context.sandbox,
    compactionModel,
    contextWindow: config.model.contextWindow,
    toolHooks: toolRegistry,
  });
}

/** 创建 agent loop 使用的压缩引擎。 */
async function createAgentCompactionEngine(params: AgentLoopParams, inputs: AgentInputs): Promise<CompactionEngine> {
  const { context, config } = params;

  const compactionDeps = buildCompactionDeps(config, context, params.models.compaction);

  const injectedRepos = params.compactionRepos;
  const engine = await createCompactionEngine(
    compactionDeps,
    { instructions: inputs.instructions, tools: inputs.tools },
    params.assistantId,
    {
      toolCompactionRepo: injectedRepos?.toolCompactionRepo,
      snapshotRepo: injectedRepos?.snapshotRepo,
    },
  );

  const { instructionsTokens, toolsTokens } = engine.budgetPolicy.overhead;
  log.info("compaction.budget_measured", {
    taskId: context.taskId,
    instructionsTokens,
    toolsTokens,
    contextWindow: config.model.contextWindow,
  });
  return engine;
}

/** 将缓存包装后的 instructions 还原为快照所需的纯文本。 */
function flattenInstructions(instructions: Instructions): string {
  if (typeof instructions === "string") return instructions;
  if (Array.isArray(instructions)) return instructions.map((m) => m.content).join("\n\n---\n\n");
  return instructions.content;
}

/** 提取模型实际收到的工具定义；单个 schema 失败不影响快照。 */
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

  // 快照只用于观测，不阻塞 turn。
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
 * 非 Anthropic 兼容端点可能拒绝 `reasoning: "none"`，因此关闭时不下发该字段。
 * Anthropic 开启思考时需显式请求摘要，否则思考块没有可见文本。
 */
function buildAgentOptions(config: RuntimeConfig): {
  reasoning?: ReasoningEffort;
  providerOptions?: { anthropic: { thinking: { type: "adaptive"; display: "summarized" } } };
} {
  const reasoning = config.reasoning ?? "none";
  if (reasoning === "none") {
    return config.reasoningProtocol === "anthropic" ? { reasoning } : {};
  }
  return {
    reasoning,
    providerOptions: { anthropic: { thinking: { type: "adaptive", display: "summarized" } } },
  };
}

/**
 * `prepareStep` 已计入 SDK 的 step 时钟，因此为压缩预留津贴。
 * execute/task 使用步级上限，避免被较短的通用工具上限截断。
 */
function buildStreamTimeouts(control: RuntimeControl | undefined) {
  const stepWorkMs = control?.timeout?.stepMs ?? DEFAULT_STEP_WORK_TIMEOUT_MS;
  const stepMs = stepWorkMs + COMPACTION_SUMMARIZE_TIMEOUT_MS;
  // `execute` (one shell command) keeps the single-step budget; `task` (a whole subagent run) gets
  // its own, larger budget so long-horizon delegations aren't aborted at ~6min. See SUBAGENT_BUDGET_MS.
  const taskMs = control?.timeout?.taskMs ?? SUBAGENT_BUDGET_MS;
  return {
    chunkMs: control?.timeout?.chunkMs ?? DEFAULT_CHUNK_TIMEOUT_MS,
    stepMs,
    toolMs: control?.timeout?.toolMs ?? DEFAULT_TOOL_TIMEOUT_MS,
    tools: {
      [`${TOOL_NAME_EXECUTE}Ms`]: stepMs,
      [`${TOOL_NAME_TASK}Ms`]: taskMs,
    },
  };
}

export interface AgentLoopResult {
  agentStream: StreamTextResult<ToolSet, RuntimeContext, never>;
  stepUsages: StepUsageData[];
}

/** main、subagent 与 team-member 共用的单轮 agent 编排。 */
export async function runAgentLoop(params: AgentLoopParams): Promise<AgentLoopResult> {
  const { context, config, input, control } = params;

  const inputs = await buildAgentInputs(params);

  const engine = await createAgentCompactionEngine(params, inputs);
  const modelMessages = await engine.buildTurnInput(input.messages);
  log.info("stream.messages_prepared", {
    taskId: context.taskId,
    inputMessages: input.messages.length,
    modelMessages: modelMessages.length,
  });

  const budgetPolicy = engine.budgetPolicy;
  const stepCompactor = engine.createStepCompactor();

  saveBudgetSnapshot(params.compactionRepos?.taskBudgetRepo, {
    taskId: params.context.taskId,
    model: params.config.model,
    policy: budgetPolicy,
    instructions: inputs.instructions,
    tools: inputs.tools,
  });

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

  const carry: StepCarry = {};

  const toolsContext: Record<string, ToolContext> = Object.fromEntries(
    Object.keys(inputs.tools).map((name) => [name, context]),
  );

  const agent = new ToolLoopAgent<never, ToolSet, RuntimeContext>({
    id: context.taskId,
    // Ephemeral, per-call prompt decorations applied at the provider boundary (cache breakpoints +
    // reminder injection) — never persisted to the message stream, so nothing accumulates across v7's
    // prepareStep carry-forward. Ordering (cache before reminder) is encapsulated in wrapPromptDecorations.
    model: wrapPromptDecorations(inputs.model, {
      reminders: {
        read: () => context.getRemindersText(),
        // Retire one-shot reminders now that they've been delivered — the domain meaning of the
        // generic `onInjected` hook lives here in core, not in the @aibuddy/ai port.
        onInjected: () => {
          for (const key of [...context.reminders.keys()]) {
            if (key.startsWith("once:")) context.clearReminder(key);
          }
        },
      },
    }),
    instructions: inputs.instructions,
    tools: inputs.tools,
    telemetry: aiTelemetry(`agent.${input.kind ?? "main"}`),
    stopWhen: [...config.stopConditions, stopOnToolCall(TOOL_NAME_REPORT_SECURITY_VIOLATION)],
    prepareStep: createPrepareStep(
      stepCompactor,
      context.taskId,
      control?.beforeStep,
      budgetPolicy,
      carry,
      Boolean(inputs.tools[TOOL_NAME_REPORT_SECURITY_VIOLATION]),
    ),
    runtimeContext: context,
    // ToolSet 擦除了动态工具的 context 泛型；上面的显式类型保证运行时值仍为 ToolContext。
    toolsContext: toolsContext as unknown as never,
    ...buildAgentOptions(config),
  });

  const stepUsages: StepUsageData[] = [];

  const agentStream = await agent.stream({
    messages: modelMessages,
    abortSignal: control?.abortSignal,
    onToolExecutionEnd: engine.onToolExecutionEnd(control?.abortSignal),
    onStepEnd: createOnStepEnd(stepUsages, carry, stepCompactor, context.taskId, context.userId, context.usageSource),
    timeout: buildStreamTimeouts(control),
  });

  return {
    agentStream,
    stepUsages,
  };
}
