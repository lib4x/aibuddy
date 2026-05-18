import type { LanguageModelUsage, StopCondition, ToolSet } from "ai";

import type { ZapvolMessage } from "@zapvol/common";

import type { BrowserBridge } from "../infra/browser-bridge";
import type { ISandbox } from "../infra/sandbox";
import type { Logger } from "../logger";
import type { KanbanService } from "../services/kanban-service";
import type { MessageCompaction } from "./compaction";
import type { ZapvolContext } from "./context";
import type { ProviderKey } from "./model";

/**
 * Three-layer compaction checkpoint — the complete compression state at a
 * point in time.
 *
 * Captured after the agent stream drains (via `captureCheckpoint()`), persisted
 * atomically into `TaskMetadata` by `finalizeRound`, and loaded at the start
 * of the next round so `prepareInitialMessages` can eagerly restore state.
 *
 * `lastStepTotalTokens` is the LLM-measured `step.usage.totalTokens` from the last step
 * of the prior round (the moment the checkpoint was taken). Optional because `undefined`
 * means "first round, no prior measurement — estimate from full message history".
 */
export interface CompactionCheckpoint {
  /** Round layer — { summarized, dropped } partition at end of Rn (cumulative) */
  compactedRounds: { summarized: number; dropped: number };
  /**
   * Tool layer — toolCallIds truncated cumulatively across all rounds up to end of Rn.
   *
   * Cumulative semantics: `createCheckpointCapture` unions the prior round's checkpoint
   * with this round's runtime `state.toolCompaction.applied`. Without this union,
   * Rn's compressions would overwrite Rn-1's ids and the per-round restoration in Rn+1
   * would lose them for any round that's still raw, making those tools reappear
   * uncompacted to the LLM.
   */
  compactedToolIds: string[];
  /**
   * Stage layer — anchorToolCallIds with stage summary applied cumulatively up to end of Rn.
   *
   * Same cumulative semantics as compactedToolIds.
   */
  compactedStageIds: string[];
  /**
   * Snapshot of `step.usage.totalTokens` from the last LLM call of Rn.
   * Undefined ⇒ first round (no prior measurement).
   */
  lastStepTotalTokens?: number;
}

/**
 * Default checkpoint for the first round of a conversation.
 * All fields at zero/empty, lastStepTotalTokens undefined (no prior measurement).
 */
export const EMPTY_COMPACTION_CHECKPOINT: CompactionCheckpoint = {
  compactedRounds: { summarized: 0, dropped: 0 },
  compactedToolIds: [],
  compactedStageIds: [],
};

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
