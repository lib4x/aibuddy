import type { LanguageModel, LanguageModelUsage, ToolSet } from "ai";

import type { AppMessage, ModelRef, ReasoningEffort } from "@aibuddy/common";
import type { ProviderKey } from "@aibuddy/ai";
import type { SnapshotRepository, ToolCompactionRepository } from "@aibuddy/compaction";
import type { MemoryService } from "@aibuddy/memory";
import type {
  DeliverySink,
  KnowledgeAccess,
  MatchingAccess,
  RunSpec,
  SubagentDefinition,
  WorkbenchAccess,
} from "@aibuddy/tool";

import type { TaskBudgetRepository } from "../repositories/task-budget-repository";
import type { RuntimeContext } from "./context";

/**
 * Injected tool-service bag — the full set of capabilities the composition root wires up
 * and passes via `runAgentLoop({ toolServices })`. Lives here (wiring layer), NOT in the
 * tool contract: `tools/types.ts`'s `ToolBuildDeps` is capability-free by design. Each tool
 * declares the slice it needs as its own `ServerToolConfig<…, TExtra>`; this bag is their union.
 * "presence enables the tool": a tier without a capability leaves that field undefined.
 */
export interface AgentToolServices {
  memoryService?: MemoryService;
  memoryRecallModel?: LanguageModel;
  knowledgeService?: KnowledgeAccess;
  workbenchService?: WorkbenchAccess;
  matchingService?: MatchingAccess;
  deliveryService?: DeliverySink;
  waitAndResume?: (input: { delaySeconds: number; prompt: string }) => Promise<{ scheduleId: string; willRunAt: Date }>;
  subagentDefs?: SubagentDefinition[];
}

/**
 * 压缩子系统的 per-run 仓 —— composition root 建好、经 runAgentLoop **注入**(刻意不挂 `context`)。
 * 仅引擎 / 观测消费。全 optional:隔离路径(subagent / chat / benchmark / 单测)不传 → 压缩降级
 * (内存 snapshot、跳过 budget 快照)。
 */
export interface AgentCompactionRepos {
  toolCompactionRepo?: ToolCompactionRepository;
  snapshotRepo?: SnapshotRepository;
  taskBudgetRepo?: TaskBudgetRepository;
}

/**
 * Agent turn 类型 —— 仅用于 logging / observability 区分(telemetry span 命名)。三家共用
 * `agentLoop` 这一个 kernel。**不参与提示词选段**:base 帧由调用方直接传给 `buildAgentInstructions`。
 */
export type AgentKind = "main" | "subagent" | "member";

/**
 * agentLoop 的入参,按角色分组:
 *   context  —— 本轮 runtime 状态        config —— 解析后的配置
 *   input    —— 要跑什么(turn 内容)     control —— 可选执行旋钮(取消 / 超时 / 每步前 hook)
 *
 * logger 不在此:各模块经 `getLogger("module")` 从 ambient 自取(traceId/userId 由平台 logger 的 ALS 注入)。
 */
export interface AgentLoopParams {
  /** 已构造的 RuntimeContext —— 本轮 runtime 状态(sandbox / services / reminders…)。 */
  context: RuntimeContext;
  /** 解析后的 agent 配置(model / tools / limits / compaction)。 */
  config: RuntimeConfig;
  /** 外层已构造的模型实例；agent loop 不关心 provider、凭证或创建方式。 */
  models: AgentLoopModels;
  /** 本轮输入 —— 要跑什么。 */
  input: TurnInput;
  /**
   * 本轮 assistant 消息 id(必填,caller 预生成,与 UIStreamParams.assistantMessageId 及最终落库的消息 id 同一个)。
   * 压缩把它 + 每步 stepIndex 盖进快照的 StepAddress,让 admin「运行时上下文」按 step 精确对齐。每个 caller 都有一个
   * 稳定 id:server/desktop 传落库消息 id,subagent 传 toolCallId,team 成员传 spawnToolCallId。
   */
  assistantId: string;
  /** 可选执行控制;省略则全走默认。 */
  control?: RuntimeControl;
  /**
   * 压缩子系统 repo —— 注入(不挂 context)。in-loop step 压缩从这里取。
   * 省略 → 隔离路径,压缩降级。turn-end 锚写入的 repo 由 caller 自管。
   */
  compactionRepos?: AgentCompactionRepos;
  /**
   * 注入的工具服务(memoryService / workbenchService / waitAndResume / subagentDefs)——
   * 构造期喂给 `buildAgentInputs` 组装 `ToolBuildDeps`,**不挂运行时 context**(服务是构造期 concern,
   * 工具在 createTools/prompt 里捕获;运行时状态才走 context)。省略 → 对应工具组不注册。
   */
  toolServices?: AgentToolServices;
}

export interface AgentLoopModels {
  execution: LanguageModel;
  compaction: LanguageModel;
  memoryRecall?: LanguageModel;
}

/** 本轮要跑什么 —— `messages` 必填,其余为可选的内容注入 / 选段。 */
export interface TurnInput {
  messages: AppMessage[];
  /**
   * 本轮 agent 类型 —— 仅用于 logging / observability(telemetry span 命名,见 `AgentKind`)。默认 `"main"`。
   * 不影响提示词:base 帧由调用方直接选定并传给 `buildAgentInstructions`。
   */
  kind?: AgentKind;
  mcpTools?: ToolSet;
  /** agent 的完整 instructions(调用方经 `buildAgentInstructions` 拼好 base 帧 + 自身特化)。见 instructions-builder。 */
  instructions: string;
  memory?: string;
}

/** 可选的执行控制旋钮 —— 全部 optional;调用方按需传。 */
export interface RuntimeControl {
  abortSignal?: AbortSignal;
  /**
   * 流超时;不传用模块级默认(120s chunk / 300s step / 120s tool)。`toolMs` 是单工具执行的兜底,
   * 给无自管超时的工具用。execute(shell,单条命令)豁免到 stepMs;task(subagent,整段 agent 运行)
   * 走独立的 `taskMs`(默认 SUBAGENT_BUDGET_MS / env `SUBAGENT_BUDGET_MS` 可配)——不再被单步预算卡死。
   */
  timeout?: { chunkMs?: number; stepMs?: number; toolMs?: number; taskMs?: number };
  /**
   * 可选的每步前副作用 hook —— 在 compaction 的 prepareStep 之前调用,无参无返回。
   * 用途:每步前改 `context.reminders` 或写 per-step 指标(team-member 注入身份 / 邮件 / 任务清单)。
   * 不允许改 messages —— 那是 compaction 的 owner;要加 reminder 走 context.setReminder(key, …),prepareStep 自动读。
   */
  beforeStep?: () => Promise<void> | void;
}

/** 把 agent 结果转成 UI 可消费 stream 的必需入参。 */
export interface UIStreamParams {
  /** 运行时 context(写 transient 状态事件)。 */
  context: RuntimeContext;
  /** 模型 id(写入 message metadata)。 */
  modelId: string;
  /** 预生成的 assistant message id。 */
  assistantMessageId: string;
  /** 消息创建时间戳。 */
  createdAt: number;
  /** 原始 UI messages(传给 toAgentUIMessageStream)。 */
  messages: AppMessage[];
}

// SubagentDefinition + SubagentRecord moved to @aibuddy/tool (tool-facing contracts);
// imported at the top. This file keeps the engine-only agent types below.

/** Step 级 usage 数据,用于 token 追踪。 */
export interface StepUsageData {
  stepIndex: number;
  usage: LanguageModelUsage;
  finishReason: string;

  /**
   * 每步进程遥测 —— onStepEnd 的"实测"半 + prepareStep 暂存的"预测"半。字段全 optional:某步若无配对的
   * prepareStep(SDK 边界)就略去预测侧。token 计数(input/output/total/reasoning/cached)不在此重复 ——
   * 它们在 `usage` 上,这里只放不在 `usage` 上的信号。持久化到 `task_step_info` 供观测;采集 fire-and-forget,不在热流路径。
   */
  /** 实际服务本步的模型(`step.response.modelId`)。 */
  model?: string;
  /** prepareStep 进入本步的 epoch ms。 */
  startedAt?: number;
  /** 本步墙钟:onStepEnd 时刻 − startedAt。 */
  durationMs?: number;
  /** prepareStep 预测的 input token 量(system + tools + messages);误差 % 读时由它与实测 inputTokens 派生,不存。 */
  predictedTokens?: number;
  /** Anthropic prompt-cache 拆分(`usage.inputTokenDetails`)。 */
  cacheReadTokens?: number;
  cacheCreationTokens?: number;
  /** MCP 收窄后本步暴露给模型的工具数。 */
  activeToolCount?: number;
  /** 本步模型实际调用的工具数 + 名字。 */
  toolCallCount?: number;
  toolNames?: string[];
  /** 本步**工具执行结果**的 char 估(`estimateTokens(step.toolResults)`)—— 预测里**唯一被估**的那一截(锚是实测)。
   *  它作为增量喂给**下一步**的 `predictedTokens`;单独落库供 admin 观测工具输出体量 / 定位预测误差来源。 */
  toolResultTokensEst?: number;
  /** prepare 时消息压缩的**压缩后落点估**(= 有效输入估),仅压缩发火时有值。压缩前尺寸复用 `predictedTokens`;
   *  省量(predicted − compacted)与有效输入误差((compacted − billed)/billed)读时派生,不落库派生值。 */
  compactedTokens?: number;
  /** 本步是否注入了 reminder / 降级提示。 */
  reminderFired?: boolean;
  /** provider 警告(如被丢弃的设置);无则 undefined。 */
  warnings?: string[];
  /** provider 响应 id,用于跨查 provider 日志。 */
  responseId?: string;
}

// ============================================================================
// Execution 层配置 —— 由 main-flow callers(task-orchestrator / agent-handler /
// chat-execution-service)消费
// ============================================================================

/**
 * 思考模式档位 —— canonical 定义在 `@aibuddy/common`(pure type + zod schema)。此处 re-export 让 agent 层
 * consumers 无需感知来源(依赖方向仍 backend → common)。语义:`"none"`=关;其余=开并指定 effort;
 * `"provider-default"`=跟随模型默认(新 Claude 默认 adaptive thinking)。
 */
export type { ReasoningEffort };

/**
 * Runtime 层的**冻结配置** —— `agentConfigService.buildAgentRuntime()` 的 loop 配置部分。
 *
 * 概念分两层:**Agent 层**(定义 / 可复用 —— `Agent`、`AgentConfig`(DB jsonb)、`SubagentDefinition`)
 * 与 **Runtime 层**(一次执行 —— 本类型 + `RuntimeContext`)。`buildAgentRuntime` 是两层之间的桥:
 * agent 定义 + tier + 请求 → 解析出本轮运行配置。
 *
 * 一次 agentLoop 调用钉住的静态参数(模型 / 工具面 / 步数 / 压缩),run 期不可变 —— 与 `RuntimeContext`
 * (同属 Runtime 层的**活状态**)配对:`Config` = 旋钮(冻结),`Context` = 运行时句柄(可变)。
 * 命名不用 `AgentConfig`(定义层已占,是 DB 存的 agent 定义)。canonical 定义放在 agent 层,供 service 层共享。
 */
export interface RuntimeConfig extends RunSpec {
  reasoningProtocol: "anthropic" | "other";
  /**
   * 思考档位。默认 `"none"`(关);开启则新 Claude 产 reasoning part、前端展示。
   * 由模型行上的 `reasoningEffort` 派生(admin 配平台模型、用户配 BYOK 模型),经 resolveModel →
   * buildAgentRuntime 带出 —— 不再走 per-message metadata。模型 task-bound,故本值随任务稳定。
   */
  reasoning?: ReasoningEffort;
}

/** 仅供外层组合根创建模型和生成后台任务；不传入 agent loop。 */
export interface AgentModelSetup {
  executionProviderKey?: ProviderKey;
  memoryRecallProviderKey?: ProviderKey;
  compaction: {
    model: ModelRef;
    providerKey?: ProviderKey;
    credentialSource: "platform" | "user";
  };
}

export interface ResolvedAgentRuntime {
  config: RuntimeConfig;
  modelSetup: AgentModelSetup;
}

/** wait-and-resume 闭包,对应 RuntimeContext.waitAndResume。 */
export type ContextWaitAndResume = (input: {
  delaySeconds: number;
  prompt: string;
}) => Promise<{ scheduleId: string; willRunAt: Date }>;
