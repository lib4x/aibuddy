import type { LanguageModelUsage, StopCondition, ToolSet } from "ai";

import type { CompactBoundaryMetadata, ZapvolMessage } from "@zapvol/common";

import type { BrowserBridge } from "../infra/browser-bridge";
import type { ISandbox } from "../infra/sandbox";
import type { Logger } from "../logger";
import type { KanbanService } from "../services/kanban-service";
import type { MessageCompaction } from "./compaction";
import type { ZapvolContext } from "./context";
import type { ProviderKey } from "./model";

/**
 * Compaction checkpoint —— 跨轮 / 跨 HITL loop 的 token + in-progress 内存快照。
 *
 * 压缩 round 的分区信息已迁移到 message 流中的 `CompactBoundaryMessage`(system role,
 * metadata.subtype="compact_boundary"),`prepareRoundMessages` 直接从 messages 找最近
 * 压缩标记派生压缩态,无需从 checkpoint 传入。本类型只保留压缩标记无法承载的事:
 *
 * 1. `lastStepTotalTokens` —— 上一步 LLM 调用的实测 totalTokens(step-level 锚点)。
 * 2. `inProgressRound` —— HITL pause 期间 in-progress round 的内存状态序列化
 *    (round 自然完成即清空)。
 * 3. `lastRoundToolMap` —— Path A 跨轮 Ct 继承(最近一轮且其 RoundSummary 未 ready)。
 */
export interface CompactionCheckpoint {
  /**
   * 上一步 LLM 调用的 `step.usage.totalTokens` 快照(含 input + cache + output + system + tools)。
   * undefined ⇒ 首轮(无上次实测)。
   *
   * 用途(Path A 后):跨轮 token 估算用 `max(estimateTokens(modelMessages), lastStepTotalTokens + tail)`,
   * 取较大值。`estimateTokens` 反映当前 messages 形态(已套 toolMap),但漏算 system + tools
   * 开销;`lastStepTotalTokens` 含 system + tools,但反映上一步压缩态(不是当前 prefix)。
   * 两者取 max 保安全偏保守。
   *
   * 旧公式 `lastStepTotalTokens + estimateTokens(tail)` 单用本字段会跨轮低估(因 messages 是
   * raw 而本字段是压缩态),详见 walkthrough §1.5。
   */
  lastStepTotalTokens?: number;
  /**
   * 仅 HITL pause 期间存在的 in-progress round 内存状态快照。
   *
   * HITL pause/resume 同 round 间隔短(秒-分钟级),大概率 < 5min cache TTL,
   * 跨 loop 持久化 byte-identical 重建是正 ROI。
   *
   * Round 自然完成 → 清空(由 lastRoundToolMap 接力跨轮承载)。
   *
   * - `toolCompactions`: stepCompactor 内存 toolMap 序列化(toolCallId → 压缩后的 ToolUIPart)
   * - `activatedExtraRounds`: step 内额外激活的 Cr round 数(超出 setup 决策的部分)
   */
  inProgressRound?: {
    toolCompactions: Record<string, unknown>;
    activatedExtraRounds: number;
  };
  /**
   * Path A: 跨轮 Ct 压缩态(最近一轮且其 RoundSummary 仍未 ready 时存在)。
   *
   * 设计动机:R_{n+1} 起手时若 R_n 的 generateRoundSummary 后台 job 未完成(race B/C),
   * Cr 路径不可用 → R_n 内 raw tool calls 会以 raw 形态进 prefix,K_RECENT 保护一旦被击穿
   * 就只剩 D1 整轮 drop —— **用户刚发的指令 / agent 刚找到的事实丢失**。
   * 继承上一轮 toolMap 让 R_n 以 Ct 压缩态进 prefix,信息**质量降级**而非**丢失**。
   *
   * 生命周期:
   * - 写入:finalizeRound 时若本轮 toolMap.size > 0 且 RoundSummary 未当场 ready
   * - 失效:R_{n+1} 起手发现 compactionMap[assistantId].roundSummary 已 ready → 不传给
   *   prepareRoundMessages / createStepCompactor,本轮 finalizeRound 自然不重写(被覆盖)
   * - 覆盖:每个 R 收尾用自己的 toolMap 覆盖(最多累积 1 轮,不堆积)
   *
   * 与 inProgressRound 互斥(同一 round 不会同时在两个字段)。
   *
   * 详见 .claude/design/compaction-cross-round-walkthrough.md §6-§9。
   */
  lastRoundToolMap?: {
    assistantId: string;
    toolCompactions: Record<string, unknown>;
  };
  /**
   * 本轮收尾(natural completion 或 HITL pause)应该 append 到消息流的压缩标记
   * (compact_boundary)metadata。`null` ⇒ 本轮没新增压缩,不必写;非空 ⇒ finalizeRound
   * 写入一条 meta role message。
   *
   * 累积写入语义:本字段含已有压缩标记记录的 rounds[] + 本轮 setup phase + step-time 新增的 round。
   * 始终只读"最近一条压缩标记",所以累积写不需要 delta 合并。
   */
  newBoundary?: CompactBoundaryMetadata | null;
}

/** Default checkpoint for the first round of a conversation. */
export const EMPTY_COMPACTION_CHECKPOINT: CompactionCheckpoint = {};

/**
 * Agent round 类型 —— 决定 [1] System Core 选用哪个 instructions(prompt-registry 消费),
 * 也用于 logging / observability 区分。三家共用 `runAgentLoop` 这一个 kernel。
 */
export type AgentKind = "main" | "subagent" | "team-member";

/** runAgentLoop 的入参。 */
export interface AgentLoopParams {
  // ── Identity ──
  /** 已构造的 ZapvolContext */
  context: ZapvolContext;

  // ── 解析后的 agent 配置(model / tools / limits / compaction)──
  config: AgentExecutionConfig;

  /**
   * 选择系统 prompt 的核心段(`CORE_INSTRUCTIONS_BY_KIND`)。默认 `"main"`。
   * 详细语义见 `AgentKind` 定义。
   */
  kind?: AgentKind;

  // ── Per-turn 输入 ──
  messages: ZapvolMessage[];
  mcpTools?: ToolSet;
  extraInstructions?: string;
  memory?: string;
  /** assistant message ID → MessageCompaction。默认空 Map(首轮)。 */
  compactionMap?: Map<string, MessageCompaction>;
  /** 上一轮的 compaction checkpoint。默认 EMPTY_COMPACTION_CHECKPOINT。 */
  checkpoint?: CompactionCheckpoint;

  // ── Execution control ──
  logger: Logger;
  abortSignal?: AbortSignal;
  /** 流超时;不传则用模块级默认(120s chunk / 300s step)。 */
  timeout?: { chunkMs?: number; stepMs?: number };
  /**
   * 可选的每步前副作用 hook —— 在 compaction 的 prepareStep 之前调用,无参数无返回。
   *
   * 用途:调用方需要每步前改 `context.reminders` 或写 per-step 指标(team-member 注入身份 /
   * 邮件 / 任务清单是典型场景)。runAgentLoop 不读返回值;messages 仍由 compaction 层独家
   * 拼装,hook 只能通过 context 的 side effect 影响下游。
   *
   * 不允许改 messages —— 那是 compaction 的 owner,直接改会跟 cache control / activeTools
   * 收窄逻辑冲突。需要 reminder 走 context.addReminder(),compaction 的 prepareStep 自动读取。
   */
  beforeStep?: () => Promise<void> | void;
  /**
   * 可选 compaction audit service —— 用于记录压缩生产 + 应用事件到 DB(observability)。
   *
   * 由 caller 注入(server 端走 PG repo,desktop 端可不传 → noop)。fire-and-forget,
   * 不阻塞 hot path。未注入时所有 producer 跳过 audit 调用。
   *
   * 详见 marketing doc § 整体执行模型 → 压缩审计。
   */
  auditService?: import("../services/compaction-audit-service").CompactionAuditService;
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
  /** Original UI messages (passed to toUIMessageStream) */
  messages: ZapvolMessage[];
}

// ============================================================================
// Subagent types — used by task tool to spawn subagents
// ============================================================================

/**
 * Fully resolved subagent definition — everything runAgentLoop() needs.
 * Business layer resolves from DB agent records + tier config, then injects into context.
 */
export interface SubagentDefinition {
  /** Agent slug (e.g., "general", "coding", "research") — used as enum value in tool schemas */
  type: string;
  /** Human-readable description — LLM uses this to choose which subagent to spawn */
  description: string;
  /** Resolved model ID (from tier + agent config) */
  modelId: string;
  /** Resolved context window of the model — drives compaction thresholds inside runAgentLoop. */
  contextWindow: number;
  /** Max steps for this subagent */
  maxSteps: number;
  /** Stop conditions (resolved by business layer) */
  stopConditions: StopCondition<ToolSet>[];
  /** Tool config keys available to this subagent */
  toolKeys: string[];
  /**
   * Compaction LLM (cheap model) — inherited from the tier so all rounds on a tier compress with the same model.
   * Required because subagents also need compaction to avoid context-window OOM during long ReAct loops.
   */
  compactionModelId: string;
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
}

// ============================================================================
// Execution 层配置 + runtime deps —— 由 streamAgentLoop 消费
// ============================================================================

/**
 * Agent 解析配置的 execution 层视图。services 层的 `AgentRuntimeConfig` 是结构超集
 * (多 tier / isUserKey),通过 TS 结构子类型直接传入即可 —— 此处独立定义只为不
 * 反向依赖 service 层。
 */
export interface AgentExecutionConfig {
  modelId: string;
  maxSteps: number;
  toolKeys: readonly string[];
  stopConditions: StopCondition<ToolSet>[];
  providerKey?: ProviderKey;
  contextWindow: number;
  compactionModelId: string;
  compactionFallbackModelId?: string;
}

/** Caller 注入到 ZapvolContext 的 runtime 能力。 */
export interface AgentRuntimeDeps {
  sandbox: ISandbox;
  memorySandbox?: ISandbox;
  browserBridge?: BrowserBridge;
  kanbanService?: KanbanService;
  waitAndResume?: ContextWaitAndResume;
  subagentDefs: SubagentDefinition[];
  timezone?: string;
}

/** wait-and-resume 闭包,对应 ZapvolContext.waitAndResume。 */
export type ContextWaitAndResume = (input: {
  delaySeconds: number;
  prompt: string;
}) => Promise<{ scheduleId: string; willRunAt: Date }>;
