import type { LanguageModelUsage, StopCondition, ToolSet } from "ai";

import type { CompactionEngineKind, ModelRef, ReasoningEffort, ZapvolMessage } from "@zapvol/common";

import type { Logger } from "../logger";
import type { ZapvolContext } from "./context";
import type { ProviderKey } from "./model";

/**
 * Agent turn 类型 —— 决定 [1] System Core 选用哪个 instructions(prompt-builder 消费),
 * 也用于 logging / observability 区分。三家共用 `agentLoop` 这一个 kernel。
 */
export type AgentKind = "main" | "subagent" | "team-member";

/**
 * agentLoop 的入参,按角色分组:
 *   context  —— 本轮 runtime 状态        config —— 解析后的配置
 *   logger   —— run-scoped 注入依赖       input  —— 要跑什么(turn 内容)
 *   control  —— 可选执行旋钮(取消 / 超时 / 每步前 hook)
 */
export interface AgentLoopParams {
  /** 已构造的 ZapvolContext —— 本轮 runtime 状态(sandbox / services / reminders…)。 */
  context: ZapvolContext;
  /** 解析后的 agent 配置(model / tools / limits / compaction)。 */
  config: AgentRunConfig;
  /** 日志器(run-scoped 注入依赖)。 */
  logger: Logger;
  /** 本轮输入 —— 要跑什么。 */
  input: AgentTurnInput;
  /** 可选执行控制;省略则全走默认。 */
  control?: AgentRunControl;
}

/** 本轮要跑什么 —— `messages` 必填,其余为可选的内容注入 / 选段。 */
export interface AgentTurnInput {
  messages: ZapvolMessage[];
  /**
   * 选择系统 prompt 的核心段(`CORE_INSTRUCTIONS_BY_KIND`)。默认 `"main"`。
   * 详细语义见 `AgentKind` 定义。
   */
  kind?: AgentKind;
  mcpTools?: ToolSet;
  extraInstructions?: string;
  memory?: string;
}

/** 可选的执行控制旋钮 —— 全部 optional;调用方按需传。 */
export interface AgentRunControl {
  abortSignal?: AbortSignal;
  /**
   * 流超时;不传则用模块级默认(120s chunk / 300s step / 120s tool)。
   * `toolMs` 是单个工具执行的默认兜底(v7 新增),给无自管超时的工具用(filesystem /
   * 搜索 / mcp)。execute(shell)与 task(subagent)在 agent-loop 内被固定豁免到 stepMs,
   * 不受此值影响 —— 详见 agent-loop 的 timeout.tools。
   */
  timeout?: { chunkMs?: number; stepMs?: number; toolMs?: number };
  /**
   * 可选的每步前副作用 hook —— 在 compaction 的 prepareStep 之前调用,无参数无返回。
   *
   * 用途:调用方需要每步前改 `context.reminders` 或写 per-step 指标(team-member 注入身份 /
   * 邮件 / 任务清单是典型场景)。agentLoop 不读返回值;messages 仍由 compaction 层独家
   * 拼装,hook 只能通过 context 的 side effect 影响下游。
   *
   * 不允许改 messages —— 那是 compaction 的 owner,直接改会跟 cache control / activeTools
   * 收窄逻辑冲突。需要 reminder 走 context.addReminder(),compaction 的 prepareStep 自动读取。
   */
  beforeStep?: () => Promise<void> | void;
}

/**
 * Required inputs for converting an agent result to a UI-consumable stream.
 */
export interface UIStreamParams {
  /** Runtime context (for writing transient state events) */
  context: ZapvolContext;
  /** Model ID (written into message metadata) */
  modelId: string;
  /** Pre-generated assistant message ID */
  assistantMessageId: string;
  /** Message creation timestamp */
  createdAt: number;
  /** Original UI messages (passed to toAgentUIMessageStream) */
  messages: ZapvolMessage[];
}

// ============================================================================
// Subagent types — used by task tool to spawn subagents
// ============================================================================

/**
 * Fully resolved subagent definition — everything agentLoop() needs.
 * Business layer resolves from DB agent records + tier config, then injects into context.
 */
export interface SubagentDefinition {
  /** Agent slug (e.g., "general", "coding", "research") — used as enum value in tool schemas */
  type: string;
  /** Human-readable description — LLM uses this to choose which subagent to spawn */
  description: string;
  /** Resolved model ID (from tier + agent config) */
  modelId: string;
  /** Resolved context window of the model — drives compaction thresholds inside agentLoop. */
  contextWindow: number;
  /** Max steps for this subagent */
  maxSteps: number;
  /** Stop conditions (resolved by business layer) */
  stopConditions: StopCondition<ToolSet>[];
  /** Tool config keys available to this subagent */
  toolKeys: string[];
  /**
   * Compaction LLM (cheap model) + its window — inherited from the tier so all rounds on a
   * tier compress with the same model. Required because subagents also need compaction to
   * avoid context-window OOM during long ReAct loops. Same `ModelRef` shape as AgentRunConfig.
   */
  compactionModel: ModelRef;
  /** Optional fallback compaction model — propagated from tier. */
  compactionFallbackModelId?: string;
  /** Agent-specific instructions (from DB agent record) */
  instructions?: string;
}

/** Execution record for a single subagent run. */
export interface SubagentExecution {
  def: SubagentDefinition;
  toolCallId: string;
  description: string;
  steps: number;
  usage: LanguageModelUsage;
  status: "completed" | "error" | "aborted";
  startedAt: number;
  completedAt: number;
}

/**
 * Step-level usage data for token tracking.
 */
export interface StepUsageData {
  stepIndex: number;
  usage: LanguageModelUsage;
  finishReason: string;

  /**
   * Per-step process telemetry — the "reality" half from onStepEnd merged with
   * the "plan" half stashed by prepareStep. Every field is optional: a step that
   * finishes without a paired prepareStep (SDK edge) just omits the plan-side ones.
   *
   * Token counts (input/output/total/reasoning/cached) are NOT duplicated here —
   * they live on `usage`; only signals that aren't on `usage` are captured below.
   * Persisted to `task_step_info` for agent observability; collection is
   * fire-and-forget and never on the hot streaming path.
   */
  /** Real model that served this step (`step.response.modelId`). */
  model?: string;
  /** epoch ms when prepareStep entered for this step. */
  startedAt?: number;
  /** Wall-clock of the step: onStepEnd time − startedAt. */
  durationMs?: number;
  /** prepareStep's predicted input-token size (system + tools + messages). The
   *  estimate error % is derived on read from this + actual inputTokens — not stored. */
  predictedInputTokens?: number;
  /** Anthropic prompt-cache split (`usage.inputTokenDetails`). */
  cacheReadTokens?: number;
  cacheCreationTokens?: number;
  /** Tools exposed to the model this step after MCP narrowing. */
  activeToolCount?: number;
  /** Tools the model actually called this step + their names. */
  toolCallCount?: number;
  toolNames?: string[];
  /** Tokens shaved by prepare-time message compaction (pre − post estimate). */
  compactionSavedTokens?: number;
  /** Whether a reminder / degradation notice was injected this step. */
  reminderFired?: boolean;
  /** Provider warnings (e.g. dropped settings); undefined when none. */
  warnings?: string[];
  /** Provider response id, for cross-referencing provider logs. */
  responseId?: string;
}

// ============================================================================
// Execution 层配置 —— 由 main-flow callers(task-orchestrator / agent-handler /
// chat-execution-service)消费
// ============================================================================

/**
 * Agent run 的解析后配置 —— `agentConfigService.buildAgentConfig()` 的返回类型。
 *
 * 一次 agentLoop 调用闭包钉住的静态参数:模型身份、工具面、步数 / context 上限、
 * 压缩模型。Per-run resolve 出来后 run 期间不可变。区别于 `ZapvolContext`(运行时
 * 状态:token counter / abort signal / reminders)。
 *
 * 命名:`AgentRunConfig` 而非 `AgentConfig` —— 后者在 `@zapvol/common` 是 DB `agents`
 * 表 jsonb 列的类型(用户为具名 agent 持久化的偏好),两个概念不能共名。
 *
 * service 层共享同一份定义,避免双向"超集 / 子集"维护成本。agent 层是更底层(被 service
 * 依赖,不依赖 service),所以 canonical 定义放这里。
 */
/**
 * 思考模式档位 —— canonical 定义在 `@zapvol/common`(pure type + zod schema,composer /
 * message metadata 复用)。这里 re-export 让 agent 层 consumers 无需感知来源,依赖方向仍是
 * backend → common。语义:`"none"` = 关;其余为开启并指定 effort;`"provider-default"` = 跟
 * 随模型默认(新 Claude 默认 adaptive thinking,即升级后"思考模式看起来开了"的来源)。
 */
export type { ReasoningEffort };

export interface AgentRunConfig {
  modelId: string;
  maxSteps: number;
  toolKeys: readonly string[];
  stopConditions: StopCondition<ToolSet>[];
  providerKey?: ProviderKey;
  contextWindow: number;
  /**
   * Compaction model bundled with its context window (choice A: tier/admin-fixed,
   * platform-resolved). The single source of truth for the compaction model's identity
   * (`.id`) AND window — lets the summarize size its input budget against the compaction
   * model's window. The fallback below is a bare id (no resolved window — only the
   * primary's window drives the budget).
   */
  compactionModel: ModelRef;
  compactionFallbackModelId?: string;
  /**
   * Preloaded user provider keys (`provider → ProviderKey`) for routing the compaction
   * model through the user's BYOK credential. Populated by composition roots ONLY when
   * `ENABLE_BYOK_COMPACTION` is on; undefined → compaction uses the platform gateway.
   * In-process secret (like `providerKey`); NEVER serialized — the worker re-resolves
   * from `userId` in the job payload. Consumed via `createCompactionModelFactory`.
   */
  compactionUserKeys?: Record<string, ProviderKey>;
  /** Which compaction engine to use. Default `rolling`; opt-in sets `v3`. */
  compactionEngine?: CompactionEngineKind;
  /**
   * 思考模式档位。默认 `"none"`(关)—— 否则新 Claude 会 adaptive thinking、产出 reasoning part,
   * 前端 v7 默认 `sendReasoning=true` 会展示(display 若为 omitted 则是空块,毫无意义)。
   * per-message:调用方从本轮用户消息 metadata.reasoning 解析后传入(可安全逐轮变化,不像
   * model / approval 需 task-bound)。
   */
  reasoning?: ReasoningEffort;
}

/** wait-and-resume 闭包,对应 ZapvolContext.waitAndResume。 */
export type ContextWaitAndResume = (input: {
  delaySeconds: number;
  prompt: string;
}) => Promise<{ scheduleId: string; willRunAt: Date }>;
