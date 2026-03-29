/**
 * Server tool registry & operations.
 *
 * Ported from myna's tools/index.ts.
 * Central registry for all server-side tool configs + utility functions.
 */

import type { ToolSet } from "ai";

import type { CompressHint, ServerToolConfig } from "@zapvol/common";

import type { ZapvolContext } from "../context";

// ============================================================================
// Tool registry
// ============================================================================

/**
 * All server tool configs.
 *
 * key: config key (single tool = tool name, tool group = group id like "filesystem")
 * value: ServerToolConfig (createTools returns ToolSet)
 *
 * Tools are registered via registerToolConfig() — typically at app startup.
 */
export const serverToolConfigs: Record<string, ServerToolConfig> = {};

/**
 * Tool name → config key mapping.
 * Needed for tool groups where multiple tool names map to one config (e.g., filesystem).
 */
const toolNameToConfigKey: Record<string, string> = {};

/**
 * Register a server tool config.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function registerToolConfig(config: ServerToolConfig<any, any>, aliases?: Record<string, string>) {
  serverToolConfigs[config.name] = config as ServerToolConfig;
  if (aliases) {
    Object.assign(toolNameToConfigKey, aliases);
  }
}

/**
 * Register tool name → config key mappings (for tool groups).
 */
export function registerToolNameMappings(mappings: Record<string, string>) {
  Object.assign(toolNameToConfigKey, mappings);
}

// ============================================================================
// Capability filtering
// ============================================================================

type SandboxCapabilities = Record<string, boolean>;

function toolSatisfiesCapabilities(config: ServerToolConfig, capabilities: SandboxCapabilities): boolean {
  const required = config.requiredCapabilities;
  if (!required?.length) return true;
  return required.every((key) => !!capabilities[key]);
}

/**
 * Filter tool config keys by sandbox capabilities.
 * Returns subset of keys whose required capabilities are satisfied.
 */
export function filterToolsByCapabilities(toolKeys: readonly string[], capabilities: SandboxCapabilities): string[] {
  const result: string[] = [];
  for (const key of toolKeys) {
    const config = serverToolConfigs[key];
    if (config && toolSatisfiesCapabilities(config, capabilities)) result.push(key);
  }
  return result;
}

// ============================================================================
// Tool operations
// ============================================================================

/**
 * Get tool config by config key.
 */
export function getServerToolConfigByKey(key: string): ServerToolConfig | undefined {
  return serverToolConfigs[key];
}

/**
 * Get tool config by tool name (resolves through name→key mapping).
 */
export function getServerToolConfigByName(name: string): ServerToolConfig | undefined {
  const key = toolNameToConfigKey[name] ?? name;
  const config = serverToolConfigs[key];
  if (config) return config;

  // MCP tool fallback: mcp_ prefixed tools belong to "mcp" config
  if (name.startsWith("mcp_")) return serverToolConfigs["mcp"];

  return undefined;
}

/**
 * Get ToolSet by config key list.
 *
 * For each key, calls config.createTools() and merges results.
 *
 * @param capabilities - sandbox capabilities for filtering (optional)
 */
export async function getServerTools(
  toolKeys: readonly string[],
  context: ZapvolContext,
  capabilities?: SandboxCapabilities,
): Promise<ToolSet> {
  const tools: ToolSet = {};

  for (const key of toolKeys) {
    const config = serverToolConfigs[key];
    if (!config) continue;
    if (capabilities && !toolSatisfiesCapabilities(config, capabilities)) continue;
    const result = await config.createTools(context);
    Object.assign(tools, result);
  }

  return tools;
}

/**
 * Aggregate tool instruction prompts from config key list.
 *
 * Calls config.prompt(context) for each key, filters empty, joins with newlines.
 * Used by prompt-registry for Layer 3 (Tool Instructions).
 */
export async function buildToolInstructionsText(toolKeys: readonly string[], context: ZapvolContext): Promise<string> {
  const parts: string[] = [];

  for (const key of toolKeys) {
    const config = serverToolConfigs[key];
    if (!config) continue;
    const text = await config.prompt(context);
    if (text.trim()) parts.push(text.trim());
  }

  return parts.join("\n\n");
}

// ============================================================================
// Stream output transformation (toClientOutput)
// ============================================================================

export type ToolOutputReducer = (output: unknown) => unknown;

/**
 * Get tool output reducers for stream transformation.
 * Maps tool name → toClientOutput function.
 */
export function getToolOutputReducers(): Record<string, ToolOutputReducer> {
  const reducers: Record<string, ToolOutputReducer> = {};
  for (const [toolName, configKey] of Object.entries(toolNameToConfigKey)) {
    const config = serverToolConfigs[configKey];
    if (config?.toClientOutput) {
      reducers[toolName] = config.toClientOutput as ToolOutputReducer;
    }
  }
  // Also check direct configs (single-tool configs where name = key)
  for (const [key, config] of Object.entries(serverToolConfigs)) {
    if (config.toClientOutput && !(key in reducers)) {
      reducers[key] = config.toClientOutput as ToolOutputReducer;
    }
  }
  return reducers;
}

// ============================================================================
// Context compression hooks (compact)
// ============================================================================

export type ToolCompactor = (
  input: Record<string, unknown>,
  output: Record<string, unknown>,
  hint: CompressHint,
) => { input?: Record<string, unknown>; output?: Record<string, unknown> } | undefined;

/**
 * Get tool compactors for context compression.
 * Maps tool name → compact function (pre-bound with toolName).
 *
 * Uses Proxy for dynamic mcp_ tool fallback.
 */
export function getToolCompactors(): Record<string, ToolCompactor> {
  const staticCompactors: Record<string, ToolCompactor> = {};

  for (const [toolName, configKey] of Object.entries(toolNameToConfigKey)) {
    const config = serverToolConfigs[configKey];
    if (config?.compact) {
      const fn = config.compact;
      staticCompactors[toolName] = (input, output, hint) => fn(toolName, input, output, hint);
    }
  }

  // Direct configs
  for (const [key, config] of Object.entries(serverToolConfigs)) {
    if (config.compact && !(key in staticCompactors)) {
      const fn = config.compact;
      staticCompactors[key] = (input, output, hint) => fn(key, input, output, hint);
    }
  }

  // MCP dynamic fallback
  const mcpConfig = serverToolConfigs["mcp"];
  if (!mcpConfig?.compact) return staticCompactors;

  const mcpCompact = mcpConfig.compact;
  return new Proxy(staticCompactors, {
    get(target, prop: string) {
      if (prop in target) return target[prop];
      if (prop.startsWith("mcp_")) {
        return (input: Record<string, unknown>, output: Record<string, unknown>, hint: CompressHint) =>
          mcpCompact(prop, input, output, hint);
      }
      return undefined;
    },
  });
}
