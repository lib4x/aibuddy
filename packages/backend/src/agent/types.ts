import type { LanguageModelUsage, PrepareStepFunction, StopCondition, ToolSet } from "ai";

import type { ZapvolMessage } from "@zapvol/common";

import type { Logger } from "../logger";
import type { CompactionStorage, MessageCompaction } from "./compaction";
import type { ZapvolContext } from "./context";
import type { ProviderKey } from "./model";

/**
 * Shared parameters for agent construction and streaming.
 *
 * All strategy decisions (model, tools, stop conditions) are made by the
 * business layer and passed in — the backend agent module provides mechanism only.
 */
export interface AgentBaseParams {
  // Core identity
  /** Runtime context */
  context: ZapvolContext;

  // Model configuration (resolved by business layer from tier + agent config)
  /** Model ID */
  modelId: string;
  /** Max agent steps before forced stop */
  maxSteps: number;
  /** Tool config key list */
  toolKeys: readonly string[];
  /** Stop conditions for the agent loop */
  stopConditions: StopCondition<ToolSet>[];

  // Optional extensions
  /** BYOK provider key — when provided, bypasses env-based gateway */
  providerKey?: ProviderKey;
  /** Additional tools from MCP servers (merged with built-in tools) */
  mcpTools?: ToolSet;
  /** Per-agent custom instructions — injected into system prompt after core prompt */
  agentInstructions?: string;
  /** User memory content from Memory service — injected into system prompt */
  memory?: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  providerOptions?: Record<string, any>;
}

/**
 * Parameters for building a ToolLoopAgent via `createAgent()`.
 */
export interface CreateAgentParams extends AgentBaseParams {
  /** Agent type (e.g., "zapvol", "coding") */
  type: string;
  /**
   * Selects which system prompt to assemble.
   * - "main" (default): full Zapvol prompt with HITL workflow.
   * - "subagent": stripped-down prompt for task-tool subagents (no clarify/confirm,
   *   delivery via `complete` tool only). See prompts/task-instructions.ts.
   */
  kind?: "main" | "subagent" | "team-member";
  /** Hook executed before each LLM call (for compaction, reminders, cache) */
  prepareStep?: PrepareStepFunction<ToolSet>;
  /** Logger instance (injected by host, use noopLogger as default) */
  logger: Logger;
}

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
 * Parameters for running one agent round (no UI stream concerns).
 */
export interface AgentRoundParams extends AgentBaseParams {
  // Message input
  /** Original UI messages */
  messages: ZapvolMessage[];
  /** Pre-generated assistant message ID */
  assistantMessageId: string;

  // Compaction config (engine needs these to decide when and how to compress)
  /** Main model context window size (tokens) — determines compaction budget threshold */
  contextWindow: number;
  /** Model ID for compaction LLM (typically a lighter/cheaper model) */
  compactionModelId: string;
  /** Fallback model ID for compaction LLM */
  compactionFallbackModelId?: string;
  /** Logger instance */
  logger: Logger;

  // Compaction state (optional — defaults to first-round empty state)
  /** assistant message ID → MessageCompaction. Defaults to empty Map (no prior compaction artifacts). */
  compactionMap?: Map<string, MessageCompaction>;
  /** Previous round's compaction checkpoint. Defaults to EMPTY_COMPACTION_CHECKPOINT (first round). */
  checkpoint?: CompactionCheckpoint;
  /** Custom compaction storage. Defaults to sandbox-based read/write via context.sandbox. */
  compactionStorage?: CompactionStorage;

  // Execution control
  /** Abort signal for cancellation */
  abortSignal?: AbortSignal;
  /** Timeout configuration */
  timeout?: { chunkMs?: number; stepMs?: number };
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
 * Fully resolved subagent definition — everything createAgent() needs.
 * Business layer resolves from DB agent records + tier config, then injects into context.
 */
export interface SubagentDefinition {
  /** Agent slug (e.g., "general", "coding", "research") — used as enum value in tool schemas */
  type: string;
  /** Human-readable description — LLM uses this to choose which subagent to spawn */
  description: string;
  /** Resolved model ID (from tier + agent config) */
  modelId: string;
  /** Max steps for this subagent */
  maxSteps: number;
  /** Stop conditions (resolved by business layer) */
  stopConditions: StopCondition<ToolSet>[];
  /** Tool config keys available to this subagent */
  toolKeys: string[];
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
