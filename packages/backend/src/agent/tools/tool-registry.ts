/**
 * Tool Registry — manages server-side tool configs.
 *
 * Encapsulates the config map and name→key mappings in a factory closure.
 * A singleton instance is exported for use across the agent module.
 *
 * Business layer can register additional tools (e.g. MCP) via `toolRegistry.register()`.
 */

import type { ToolSet } from "ai";

import type { SandboxCapabilities } from "@zapvol/common";

import type { ZapvolContext } from "../context";
import type { CompactContext, CompactHint, CompactResult, ServerToolConfig } from "./types";

// ============================================================================
// Types
// ============================================================================

export type ToolOutputReducer = (output: unknown) => unknown;

export type ToolCompactFn = (
  input: Record<string, unknown>,
  output: Record<string, unknown>,
  hint: CompactHint,
  ctx: CompactContext,
) => Promise<CompactResult | undefined> | CompactResult | undefined;

// ============================================================================
// Factory
// ============================================================================

export function createToolRegistry() {
  /** Config key → ServerToolConfig */
  const configs: Record<string, ServerToolConfig> = {};

  /** Tool name → config key (for tool groups like filesystem → ls/read_file/...) */
  const nameToKey: Record<string, string> = {};

  // ── Registration ────────────────────────────────────────────

  function register(config: ServerToolConfig<any, any>) {
    configs[config.name] = config as ServerToolConfig;
  }

  function registerNameMappings(mappings: Record<string, string>) {
    Object.assign(nameToKey, mappings);
  }

  // ── Lookup ──────────────────────────────────────────────────

  function getConfigByKey(key: string): ServerToolConfig | undefined {
    return configs[key];
  }

  /**
   * Get config by tool name (resolves through name→key mapping).
   *
   * Falls back to "mcp" config for names containing `_` that aren't core tools —
   * MCP tools are namespaced as `${serverName}_${toolName}`.
   */
  function getConfigByName(name: string): ServerToolConfig | undefined {
    const key = nameToKey[name] ?? name;
    const config = configs[key];
    if (config) return config;
    if (name.includes("_")) return configs["mcp"];
    return undefined;
  }

  // ── Capability filtering ────────────────────────────────────

  function satisfiesCapabilities(config: ServerToolConfig, capabilities: SandboxCapabilities): boolean {
    const required = config.requiredCapabilities;
    if (!required?.length) return true;
    return required.every((key) => capabilities[key]);
  }

  function filterByCapabilities(toolKeys: readonly string[], capabilities: SandboxCapabilities): string[] {
    const result: string[] = [];
    for (const key of toolKeys) {
      const config = configs[key];
      if (config && satisfiesCapabilities(config, capabilities)) result.push(key);
    }
    return result;
  }

  // ── Tool operations ─────────────────────────────────────────

  async function instantiateTools(
    toolKeys: readonly string[],
    context: ZapvolContext,
    capabilities: SandboxCapabilities,
  ): Promise<ToolSet> {
    const tools: ToolSet = {};
    for (const key of toolKeys) {
      const config = configs[key];
      if (!config) continue;
      if (!satisfiesCapabilities(config, capabilities)) continue;
      const result = await config.createTools(context);
      assertToolInputSchemas(key, result);
      Object.assign(tools, result);
    }
    return tools;
  }

  /**
   * Fail-fast shape check before the tools ever reach the model provider. Anthropic
   * / Bedrock / Vertex all require the tool input_schema to be a top-level JSON Schema
   * `{"type":"object"…}`; a raw `z.discriminatedUnion` or `z.union` serialises to
   * `{"anyOf":[…]}` with no top-level `type` and gets rejected with a cryptic
   * `tools.N.custom.input_schema.type: Field required`. Catching it here points
   * straight at the misconfigured tool.
   */
  function assertToolInputSchemas(configKey: string, toolSet: Record<string, unknown>): void {
    for (const [name, t] of Object.entries(toolSet)) {
      const schema = (t as { inputSchema?: { jsonSchema?: { type?: unknown } } }).inputSchema;
      const jsonSchema = schema?.jsonSchema;
      if (!jsonSchema) continue; // non-zod schemas bypass the check
      if (jsonSchema.type !== "object") {
        throw new Error(
          `Tool "${name}" (config key "${configKey}") has input_schema without top-level "type":"object". ` +
            `Wrap discriminated unions / unions inside z.object({...}) — Anthropic/Bedrock/Vertex reject the raw form ` +
            `with "tools.N.custom.input_schema.type: Field required".`,
        );
      }
    }
  }

  async function buildInstructionsText(toolKeys: readonly string[], context: ZapvolContext): Promise<string> {
    const parts: string[] = [];
    for (const key of toolKeys) {
      const config = configs[key];
      if (!config) continue;
      const text = await config.prompt(context);
      if (text.trim()) parts.push(text.trim());
    }
    return parts.join("\n\n");
  }

  // ── Consistency check ───────────────────────────────────────

  /**
   * Startup consistency check — catches tool-registration drift.
   *
   * Verifies that registered config keys match TOOL_CONFIG_METAS and that
   * all name→key mappings point to registered configs. Throws on mismatch.
   */
  function assertConsistent(metaKeys: readonly string[], exclude: readonly string[] = []): void {
    const excludeSet = new Set(exclude);
    const registered = Object.keys(configs).filter((k) => !excludeSet.has(k));
    const declared = new Set(metaKeys);

    const missingMeta = registered.filter((k) => !declared.has(k));
    const orphanMeta = [...declared].filter((k) => !configs[k]);

    const badMappings = Object.entries(nameToKey).filter(
      ([, configKey]) => !configs[configKey] && !excludeSet.has(configKey),
    );

    if (missingMeta.length === 0 && orphanMeta.length === 0 && badMappings.length === 0) return;

    const lines = [
      "Tool registry / TOOL_CONFIG_METAS drift detected:",
      missingMeta.length ? `  registered but missing TOOL_CONFIG_METAS entry: ${missingMeta.join(", ")}` : "",
      orphanMeta.length ? `  in TOOL_CONFIG_METAS but not registered: ${orphanMeta.join(", ")}` : "",
      badMappings.length
        ? `  tool-name mappings pointing at unregistered config keys: ${badMappings
            .map(([name, key]) => `${name}→${key}`)
            .join(", ")}`
        : "",
      "  Fix: update both @zapvol/common/ai/constants.ts (TOOL_CONFIG_METAS) and init-tools.ts.",
    ]
      .filter(Boolean)
      .join("\n");

    throw new Error(lines);
  }

  // ── Stream output reducers ──────────────────────────────────

  function getOutputReducers(): Record<string, ToolOutputReducer> {
    const reducers: Record<string, ToolOutputReducer> = {};
    for (const [toolName, configKey] of Object.entries(nameToKey)) {
      const config = configs[configKey];
      if (config?.toClientOutput) {
        reducers[toolName] = config.toClientOutput as ToolOutputReducer;
      }
    }
    for (const [key, config] of Object.entries(configs)) {
      if (config.toClientOutput && !(key in reducers)) {
        reducers[key] = config.toClientOutput as ToolOutputReducer;
      }
    }
    return reducers;
  }

  // ── Compaction hooks ────────────────────────────────────────

  function getCompactors(): Record<string, ToolCompactFn> {
    const staticCompactors: Record<string, ToolCompactFn> = {};

    for (const [toolName, configKey] of Object.entries(nameToKey)) {
      const config = configs[configKey];
      if (config?.compact) {
        const fn = config.compact;
        staticCompactors[toolName] = (input, output, hint, ctx) => fn(toolName, input, output, hint, ctx);
      }
    }

    for (const [key, config] of Object.entries(configs)) {
      if (config.compact && !(key in staticCompactors)) {
        const fn = config.compact;
        staticCompactors[key] = (input, output, hint, ctx) => fn(key, input, output, hint, ctx);
      }
    }

    const mcpConfig = configs["mcp"];
    if (!mcpConfig?.compact) return staticCompactors;

    const mcpCompact = mcpConfig.compact;
    return new Proxy(staticCompactors, {
      get(target, prop: string) {
        if (prop in target) return target[prop];
        if (prop.includes("_")) {
          return (
            input: Record<string, unknown>,
            output: Record<string, unknown>,
            hint: CompactHint,
            ctx: CompactContext,
          ) => mcpCompact(prop, input, output, hint, ctx);
        }
        return undefined;
      },
    });
  }

  return {
    register,
    registerNameMappings,
    getConfigByKey,
    getConfigByName,
    filterByCapabilities,
    instantiateTools,
    buildInstructionsText,
    assertConsistent,
    getOutputReducers,
    getCompactors,
  };
}

export type ToolRegistry = ReturnType<typeof createToolRegistry>;

/** Singleton instance — initialized empty, populated by `initToolRegistry()` */
export const toolRegistry = createToolRegistry();
