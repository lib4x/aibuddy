import type { LanguageModelUsage, StopCondition, ToolSet } from "ai";

import type { ZapvolMessage } from "@zapvol/common";

import type { BrowserBridge } from "../infra/browser-bridge";
import type { ISandbox } from "../infra/sandbox";
import type { Logger } from "../logger";
import type { KanbanService } from "../services/kanban-service";
import type { ZapvolContext } from "./context";
import type { ProviderKey } from "./model";

/**
 * Compaction checkpoint()—— 跨 stream() 调用续命的最小内存快照。
 *
 * 历史上的 compact_boundary / prevTurn / newBoundary 字段已删除:没有 turn-replace
 * 概念,prefix 形态由 buildLoopInput + DB 里的 CompactionEntry 一次重建,不需要快照。
 */
export interface CompactionCheckpoint {
  /**
   * 上一步 LLM 调用的 `step.usage.totalTokens` 快照(含 input + cache + output + system + tools)。
   * undefined ⇒ 首轮(无上次实测)。
   *
   * 跨轮 token 估算 `max(estimateTokens(modelMessages), prevStepTotalTokens + tail)` 用。
   */
  prevStepTotalTokens?: number;
  /**
   * 已开始未完成的 turn 内存状态 —— 跨 `agent.stream()` 调用续命所需的最小信息。
   *
   * 触发场景:HITL pause / abort+resume / crash 重启 / 进程迁移 等。turn 自然完成 → 清空。
   *
   * `toolCompactions`: stepRunner 内存 appliedByCallId 序列化(toolCallId → 压缩后的 ToolUIPart)。
   */
  inFlightTurn?: {
    toolCompactions: Record<string, unknown>;
  };
}

/** Default checkpoint for the first turn of a conversation. */
export const EMPTY_COMPACTION_CHECKPOINT: CompactionCheckpoint = {};

/**
 * Agent turn 类型 —— 决定 [1] System Core 选用哪个 instructions(prompt-registry 消费),
 * 也用于 logging / observability 区分。三家共用 `runAgentLoop` 这一个 kernel。
 */
export type AgentKind = "main" | "subagent" | "team-member";

/** runAgentLoop 的入参。 */
export interface AgentLoopParams {
  // ── Identity ──
  /** 已构造的 ZapvolContext */
  context: ZapvolContext;

  // ── 解析后的 agent 配置(model / tools / limits / compaction)──
  config: AgentRunConfig;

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
 * Agent run 的解析后配置 —— `agentConfigService.buildAgentConfig()` 的返回类型。
 *
 * 一次 runAgentLoop 调用闭包钉住的静态参数:模型身份、工具面、步数 / context 上限、
 * 压缩模型。Per-run resolve 出来后 run 期间不可变。区别于 `ZapvolContext`(运行时
 * 状态:token counter / abort signal / reminders)。
 *
 * 命名:`AgentRunConfig` 而非 `AgentConfig` —— 后者在 `@zapvol/common` 是 DB `agents`
 * 表 jsonb 列的类型(用户为具名 agent 持久化的偏好),两个概念不能共名。
 *
 * service 层共享同一份定义,避免双向"超集 / 子集"维护成本。agent 层是更底层(被 service
 * 依赖,不依赖 service),所以 canonical 定义放这里。
 */
export interface AgentRunConfig {
  modelId: string;
  maxSteps: number;
  toolKeys: readonly string[];
  stopConditions: StopCondition<ToolSet>[];
  providerKey?: ProviderKey;
  contextWindow: number;
  compactionModelId: string;
  compactionFallbackModelId?: string;
}

/**
 * Caller 注入到 ZapvolContext 的能力依赖(per-run)。
 *
 * 跟 `AgentRunConfig` 是 streamAgentLoop 入参的一对:
 * - `AgentRunConfig` —— per-run **数据/标识/限制**(modelId / toolKeys / maxSteps,纯可序列化)
 * - `AgentRunDeps` —— per-run **能力/服务/资源**(sandbox / browserBridge / subagentDefs,活对象 + callbacks)
 *
 * 不同 host(server / desktop / 单测)在 wiring 层提供各自的实现注入到这里;agent 层只声明接口。
 */
export interface AgentRunDeps {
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
