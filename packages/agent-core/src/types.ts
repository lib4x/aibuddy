import type { LanguageModelUsage, PrepareStepFunction, ToolSet } from "ai";

import type { ModelTier, ZapvolMessage } from "@zapvol/common";

import type { CompactionDeps, MessageCompaction } from "./compaction";
import type { ZapvolContext } from "./context";
import type { Logger } from "./logger";
import type { ProviderKeyMap } from "./model";

/**
 * Shared parameters for agent construction and streaming.
 */
export interface AgentBaseParams {
  /** Runtime context */
  context: ZapvolContext;
  /** Model slug override */
  modelId?: string;
  /** Model tier — controls model access and tool availability */
  tier?: ModelTier;
  /** Max agent steps before forced stop */
  maxSteps?: number;
  /** Tool config key list — when omitted, agentFactory uses tier defaults */
  toolKeys?: readonly string[];
  /** BYOK provider keys — when provided, bypasses env-based gateway */
  providerKeys?: ProviderKeyMap;
  /** Additional tools from MCP servers (merged with built-in tools) */
  mcpTools?: ToolSet;
  /** Per-agent custom instructions — injected into system prompt after core prompt */
  agentInstructions?: string;
}

/**
 * Parameters for building a ToolLoopAgent via agentFactory.
 *
 * logger is required here because agentFactory has no compactionDeps to derive it from.
 */
export interface AgentBuildParams extends AgentBaseParams {
  /** Agent type (e.g., "zapvol", "coding") */
  type: string;
  /** User memory content from Memory service */
  memory?: string;
  /** Hook executed before each LLM call (for compaction, reminders, cache) */
  prepareStep?: PrepareStepFunction<ToolSet>;
  /** Logger instance (injected by host, use noopLogger as default) */
  logger: Logger;
}

/**
 * Parameters for building an agent stream.
 *
 * logger is derived from compactionDeps.logger — no need to pass separately.
 */
export interface AgentStreamParams extends AgentBaseParams {
  /** Original UI messages — for toUIMessageStream + prepareInitialMessages 输入 */
  messages: ZapvolMessage[];
  /** assistant message ID → MessageCompaction（从 DB compaction 列构建） */
  compactionMap: Map<string, MessageCompaction>;
  /** 压缩依赖（由应用层构建，logger 从这里取） */
  compactionDeps: CompactionDeps;
  /** 上一轮末尾的上下文 token 总量（精确值，首轮为 undefined） */
  lastContextTokens?: number;
  /** Pre-generated assistant message ID */
  assistantMessageId: string;
  /** Abort signal for cancellation */
  abortSignal?: AbortSignal;
  /** When true, skip toUIMessageStream() — caller consumes agentResult directly (e.g. WS chat) */
  skipUIStream?: boolean;
}

/**
 * Step-level usage data for token tracking.
 */
export interface StepUsageData {
  stepIndex: number;
  usage: LanguageModelUsage;
  finishReason: string;
}
