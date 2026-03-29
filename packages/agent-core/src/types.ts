import type { LanguageModelUsage, PrepareStepFunction, ToolSet } from "ai";

import type { ModelTier, ZapvolMessage } from "@zapvol/common";

import type { CompactionDeps, GlobalSummary, MessageCompaction } from "./compaction";
import type { ZapvolContext } from "./context";
import type { ProviderKeyMap } from "./model";

/**
 * Configuration for building a ToolLoopAgent via agentFactory.
 */
export interface AgentBuildConfig {
  /** Agent type (e.g., "zapvol", "coding") */
  type: string;
  /** Model tier — controls model access and tool availability */
  tier: ModelTier;
  /** Runtime context */
  context: ZapvolContext;
  /** Model slug override */
  modelId?: string;
  /** Tool config key list — when omitted, agentFactory uses tier defaults */
  toolKeys?: readonly string[];
  /** Max agent steps before forced stop */
  maxSteps?: number;
  /** User memory content from Memory service */
  memory?: string;
  /** Hook executed before each LLM call (for compaction, reminders, cache) */
  prepareStep?: PrepareStepFunction<ToolSet>;
  /** BYOK provider keys — when provided, bypasses env-based gateway */
  providerKeys?: ProviderKeyMap;
  /** Additional tools from MCP servers (merged with built-in tools) */
  mcpTools?: ToolSet;
}

/**
 * Parameters for building an agent stream.
 */
export interface AgentStreamParams {
  context: ZapvolContext;
  /** Original UI messages — for toUIMessageStream + prepareInitialMessages 输入 */
  messages: ZapvolMessage[];
  /** assistant message ID → MessageCompaction（从 DB compaction 列构建） */
  compactionMap: Map<string, MessageCompaction>;
  /** 压缩依赖（由应用层构建：taskId + storage + createModel + contextWindow + compactionModelId） */
  compactionDeps: CompactionDeps;
  /** 上一轮末尾的上下文 token 总量（精确值，首轮为 undefined） */
  lastContextTokens?: number;
  /** 全局摘要（覆盖最旧的 N 轮，从 task.metadata 读取） */
  globalSummary?: GlobalSummary;
  /** Pre-generated assistant message ID */
  assistantMessageId: string;
  /** Abort signal for cancellation */
  abortSignal?: AbortSignal;
  /** Explicit model slug */
  modelId?: string;
  /** Model tier for agent capability config */
  tier?: ModelTier;
  /** Tool config keys to enable */
  toolKeys?: readonly string[];
  /** BYOK provider keys — when provided, bypasses env-based gateway */
  providerKeys?: ProviderKeyMap;
  /** Additional tools from MCP servers (merged with built-in tools) */
  mcpTools?: Record<string, unknown>;
}

/**
 * Step-level usage data for token tracking.
 */
export interface StepUsageData {
  stepIndex: number;
  usage: LanguageModelUsage;
  finishReason: string;
}
