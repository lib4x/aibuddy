/**
 * Tool Discovery — manages MCP tool visibility for context window savings.
 *
 * When many MCP tools are connected, their schemas consume a significant portion
 * of the context window. This module tracks which MCP tools have been "discovered"
 * via tool_search and controls which tools are visible to the model via Vercel AI
 * SDK's `activeTools` filtering.
 *
 * The discovery state is ephemeral — created per `runAgentStream` call and not
 * persisted across rounds. On subsequent rounds, the model can re-discover tools
 * via tool_search (typically guided by prior tool_call/tool_result in history).
 */

import type { ToolSet } from "ai";

import { TOOL_NAME_TOOL_SEARCH } from "@zapvol/common";

import { estimateTokens } from "../utils/token-utils";

export interface DiscoverableToolEntry {
  name: string;
  description: string;
}

export interface ToolDiscoveryPool {
  /** All discoverable MCP tool entries (name + description) */
  readonly deferred: ReadonlyArray<DiscoverableToolEntry>;
  /** Set of tool names that have been discovered via tool_search */
  readonly discovered: ReadonlySet<string>;
  /** Core (non-MCP) tool names — always visible */
  readonly coreToolNames: readonly string[];
  /** Add tool names to the discovered set */
  discover(names: string[]): void;
  /** Whether discovery is active (discoverable list is non-empty) */
  readonly active: boolean;
  /** Returns tool names that should be in activeTools for prepareStep */
  getActiveToolNames(): string[];
}

/**
 * Estimate token count for MCP tool schemas.
 *
 * Delegates to the shared `estimateTokens` (js-tiktoken backed, with chars/4 fallback).
 */
export function estimateMcpSchemaTokens(mcpTools: ToolSet): number {
  return estimateTokens(mcpTools);
}

/** Default threshold: defer when MCP schemas exceed 10% of context window */
const DEFAULT_THRESHOLD_RATIO = 0.1;

/**
 * Create a ToolDiscoveryPool if MCP tool schemas exceed the context window threshold.
 *
 * Returns null if:
 * - No MCP tools are provided
 * - Estimated MCP schema tokens are below the threshold
 *
 * @param mcpTools       Full MCP ToolSet from MCP client manager
 * @param coreToolNames  Names of all core (non-MCP) tools — always visible
 * @param contextWindow  Model context window size in tokens
 * @param thresholdRatio Fraction of context window that triggers deferral (default 0.10)
 */
export function createToolDiscovery(
  mcpTools: ToolSet,
  coreToolNames: string[],
  contextWindow: number,
  thresholdRatio: number = DEFAULT_THRESHOLD_RATIO,
): ToolDiscoveryPool | null {
  const mcpToolNames = Object.keys(mcpTools);
  if (mcpToolNames.length === 0) return null;

  const estimatedTokens = estimateMcpSchemaTokens(mcpTools);
  const threshold = Math.floor(contextWindow * thresholdRatio);

  if (estimatedTokens <= threshold) return null;

  const entries: DiscoverableToolEntry[] = mcpToolNames.map((name) => {
    const t = mcpTools[name] as { description?: string };
    return { name, description: t.description ?? "" };
  });

  const discovered = new Set<string>();

  // Pre-compute base active list (core + tool_search) — immutable after creation
  const baseActiveNames = coreToolNames.includes(TOOL_NAME_TOOL_SEARCH)
    ? [...coreToolNames]
    : [...coreToolNames, TOOL_NAME_TOOL_SEARCH];

  // Cache: invalidated on discover(), rebuilt on next getActiveToolNames()
  let cachedActiveNames: string[] | null = baseActiveNames;

  return {
    get deferred() {
      return entries;
    },
    get discovered() {
      return discovered;
    },
    get coreToolNames() {
      return coreToolNames;
    },
    discover(names: string[]) {
      let changed = false;
      for (const n of names) {
        if (!discovered.has(n)) {
          discovered.add(n);
          changed = true;
        }
      }
      if (changed) cachedActiveNames = null;
    },
    get active() {
      return entries.length > 0;
    },
    getActiveToolNames(): string[] {
      if (cachedActiveNames) return cachedActiveNames;
      cachedActiveNames = [...baseActiveNames, ...discovered];
      return cachedActiveNames;
    },
  };
}
