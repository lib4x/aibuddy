import type { LanguageModelUsage, PrepareStepFunction, StopCondition, ToolSet } from "ai";

import type { ZapvolMessage } from "@zapvol/common";

import type { Logger } from "../logger";
import type { CompactionDeps, MessageCompaction } from "./compaction";
import type { ZapvolContext } from "./context";
import type { ProviderKeyMap } from "./model";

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
  /** BYOK provider keys — when provided, bypasses env-based gateway */
  providerKeys?: ProviderKeyMap;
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
 * Parameters for building a ToolLoopAgent via agentFactory.
 */
export interface AgentBuildParams extends AgentBaseParams {
  /** Agent type (e.g., "zapvol", "coding") */
  type: string;
  /** Hook executed before each LLM call (for compaction, reminders, cache) */
  prepareStep?: PrepareStepFunction<ToolSet>;
  /** Logger instance (injected by host, use noopLogger as default) */
  logger: Logger;
}

/**
 * Parameters for running an agent stream (no UI stream concerns).
 */
export interface AgentRunParams extends AgentBaseParams {
  // Message input
  /** Original UI messages */
  messages: ZapvolMessage[];
  /** Pre-generated assistant message ID */
  assistantMessageId: string;

  // Compaction (context compression)
  /** assistant message ID → MessageCompaction */
  compactionMap: Map<string, MessageCompaction>;
  /** Compaction dependencies (business layer constructs) */
  compactionDeps: CompactionDeps;
  /** Previous round's context token count (undefined for first round) */
  lastContextTokens?: number;
  /**
   * Previous round's compressed round count (undefined for first round).
   *
   * Number of oldest rounds in summary/dropped state when lastContextTokens was measured.
   * Paired with lastContextTokens for accurate initial budget estimation.
   */
  priorCompactedCount?: number;
  /**
   * Previous round's applied tool-truncation toolCallIds (Tier 1 index).
   *
   * Paired with lastContextTokens; used by prepareInitialMessages's per-round restoration
   * (restoreRoundCompactions) to eagerly match Rn's end-state exactly.
   */
  priorCompactedToolIds?: string[];
  /**
   * Previous round's applied stage-summary anchorToolCallIds (Tier 2 stage index).
   *
   * Same semantics as priorCompactedToolIds but for stage-aware compaction.
   */
  priorCompactedStageIds?: string[];

  // Execution control
  /** Abort signal for cancellation */
  abortSignal?: AbortSignal;
  /** Timeout configuration */
  timeout?: { chunkMs?: number; stepMs?: number };
}

/**
 * Options for converting agent result to UI-consumable stream.
 */
export interface UIStreamOptions {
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
 * Fully resolved subagent definition — everything agentFactory.create() needs.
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
