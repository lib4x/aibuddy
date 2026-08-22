/**
 * Tool deferral strategy — picks HOW deferrable MCP tools are surfaced to the model.
 *
 * The decision of WHICH tools to defer (count thresholds) is shared and lives in
 * `pickDeferredMcpTools` (tool-discovery.ts). This module owns the per-provider dispatch:
 *
 *   - `"anthropic"` → native tool search. Deferred MCP tools carry `providerOptions.anthropic.deferLoading`
 *     and a server-executed `tool_search_bm25` tool is injected. The Anthropic API hides deferred tool
 *     schemas from the model's context and expands them on-demand via `tool_reference` — the tools array
 *     stays constant across steps, so the prompt-cache prefix never churns. Deferred tools remain normal
 *     client-executed function tools (their `execute` still runs locally).
 *   - `"openai"` → native tool search via the Responses API (`providerOptions.openai.deferLoading` +
 *     server-executed `tool_search`). Same cache-stable shape as anthropic. Only genuine OpenAI BYOK
 *     routes to Responses (see `usesOpenAIResponsesProtocol` / `createModel`);
 *     third-party OpenAI-compatible endpoints and the platform gateway stay on the fallback.
 *   - `"activeTools"` → the portable fallback (tool-discovery pool + aibuddy's own `tool_search`, filtered
 *     via `activeTools` in prepareStep). Used for every provider without a native tool-search surface.
 */

import { anthropic } from "@ai-sdk/anthropic";
import { openai } from "@ai-sdk/openai";
import type { Tool, ToolSet } from "ai";

import { TOOL_NAME_TOOL_SEARCH } from "@aibuddy/common";

import type { ProviderKey } from "@aibuddy/ai";
import { usesGenuineAnthropicProtocol, usesOpenAIResponsesProtocol } from "@aibuddy/ai";

/** How deferrable MCP tools are surfaced for a given model/provider. */
export type DeferralStrategy = "anthropic" | "openai" | "activeTools";

/**
 * Native-deferral descriptor, computed once at turn setup and consumed by `buildAgentInputs`.
 * Present on context iff a native strategy applies AND there is a non-empty deferred set.
 */
export interface NativeDeferral {
  strategy: Exclude<DeferralStrategy, "activeTools">;
  /** MCP tool names to mark `deferLoading` (subset of the connected MCP tools). */
  deferredNames: ReadonlySet<string>;
}

/** Anthropic Haiku does not support `tool_reference` expansion — must use the activeTools fallback. */
function isHaikuModel(modelId: string): boolean {
  return modelId.toLowerCase().includes("haiku");
}

/**
 * Resolve the deferral strategy for a model. Order matters: check native surfaces first, fall back last.
 *
 * `"anthropic"` — genuine first-party Anthropic with `tool_reference` support (Opus/Sonnet 4.x, not
 *                 Haiku; excludes DeepSeek-style `/anthropic` compat shims).
 * `"openai"`    — genuine OpenAI BYOK on the Responses API (mirrors `createModel`'s routing exactly).
 * `"activeTools"` — everything else (compat shims, third-party OpenAI-compat, Gemini, xAI, …).
 */
export function resolveDeferralStrategy(modelId: string, providerKey?: ProviderKey): DeferralStrategy {
  if (usesGenuineAnthropicProtocol(modelId, providerKey) && !isHaikuModel(modelId)) {
    return "anthropic";
  }
  if (usesOpenAIResponsesProtocol(modelId, providerKey)) {
    return "openai";
  }
  return "activeTools";
}

/** Non-destructively add `providerOptions.<provider>.deferLoading = true` to a tool. */
function markDeferLoading(tool: Tool, provider: NativeDeferral["strategy"]): Tool {
  const prev = tool.providerOptions ?? {};
  return {
    ...tool,
    providerOptions: {
      ...prev,
      [provider]: { ...(prev[provider] ?? {}), deferLoading: true },
    },
  };
}

/**
 * Apply native deferral to a toolset: flag the deferred MCP tools with `deferLoading` (under the
 * strategy's provider namespace) and inject that provider's server-executed tool-search tool
 * (overwriting aibuddy's own `tool_search`, which is only used on the activeTools path). Non-deferred
 * tools pass through untouched. In both cases the server expands referenced tools on-demand, so the
 * tools array stays constant across steps and the prompt-cache prefix never churns.
 */
export function applyNativeDeferral(tools: ToolSet, deferral: NativeDeferral): ToolSet {
  const out: ToolSet = {};
  for (const [name, tool] of Object.entries(tools)) {
    out[name] = deferral.deferredNames.has(name) ? markDeferLoading(tool, deferral.strategy) : tool;
  }
  out[TOOL_NAME_TOOL_SEARCH] =
    deferral.strategy === "anthropic"
      ? anthropic.tools.toolSearchBm25_20251119()
      : openai.tools.toolSearch({ execution: "server" });
  return out;
}
