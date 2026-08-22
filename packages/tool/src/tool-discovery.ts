/**
 * Tool Discovery — manages MCP tool visibility to keep the model's tool loadout manageable.
 *
 * When many MCP tools are connected they both bloat the prompt and degrade tool selection
 * (the model picks worse as the list grows). Above a COUNT threshold we defer the MCP tools
 * (hidden from the model via Vercel AI SDK's `activeTools` filtering) and expose `tool_search`
 * so the model surfaces the ones it needs on demand. The trigger is deliberately count-based and
 * window-independent — a 1M-token window doesn't make 300 tools any easier to choose between.
 *
 * The discovery state is ephemeral — created per agent turn (`agentLoop`) call and not
 * persisted across rounds. On subsequent rounds, the model can re-discover tools
 * via tool_search (typically guided by prior tool_call/tool_result in history).
 */

import type { ModelMessage, ToolSet } from "ai";

import { TOOL_NAME_TOOL_SEARCH } from "@aibuddy/common";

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
 * Per-server trigger: defer a single MCP server's tools once IT alone connects more than this many.
 * Window-independent — a bulky server should go behind `tool_search` regardless of window size.
 */
export const DEFAULT_MCP_PER_SERVER_DEFER_COUNT = 10;

/**
 * Aggregate fallback: even if no single server is bulky, defer ALL MCP tools once the combined count
 * blows past this — many small servers pile up and overwhelm tool selection just the same.
 */
export const DEFAULT_MCP_AGGREGATE_DEFER_COUNT = 30;

/**
 * Pick WHICH MCP tools to defer (hybrid rule) — the shared decision, provider-agnostic:
 *  - any server with > `perServerCount` tools → that server's tools are deferred;
 *  - if the combined MCP count > `aggregateCount` → defer everything.
 *
 * Returned set is empty when nothing needs deferring (small, non-bulky loadout). Both the activeTools
 * pool (`createToolDiscovery`) and the native path (`applyNativeDeferral`) consume this so the "should
 * defer" policy stays single-sourced across strategies.
 *
 * @param mcpTools     Full MCP ToolSet (flat, names are `${server}_${tool}`)
 * @param serverNames  Connected MCP server names — used to attribute each tool to its server
 * @param perServerCount
 * @param aggregateCount
 */
export function pickDeferredMcpTools(
  mcpTools: ToolSet,
  serverNames: string[],
  perServerCount: number = DEFAULT_MCP_PER_SERVER_DEFER_COUNT,
  aggregateCount: number = DEFAULT_MCP_AGGREGATE_DEFER_COUNT,
): Set<string> {
  const deferredNames = new Set<string>();
  const mcpToolNames = Object.keys(mcpTools);
  if (mcpToolNames.length === 0) return deferredNames;

  // Attribute each tool to its server. Server names can contain underscores, so match against the
  // KNOWN server-name set (longest prefix wins) rather than blindly splitting on `_`. Unknown owner
  // → its own single-tool bucket (never crosses the per-server cap).
  const byLongest = [...serverNames].sort((a, b) => b.length - a.length);
  const ownerOf = (toolName: string): string => {
    for (const s of byLongest) if (toolName.startsWith(`${s}_`)) return s;
    return toolName;
  };
  const byServer = new Map<string, string[]>();
  for (const name of mcpToolNames) {
    const owner = ownerOf(name);
    const arr = byServer.get(owner);
    if (arr) arr.push(name);
    else byServer.set(owner, [name]);
  }

  // Hybrid decision → the set of tool names to defer.
  if (mcpToolNames.length > aggregateCount) {
    for (const name of mcpToolNames) deferredNames.add(name);
  } else {
    for (const names of byServer.values()) {
      if (names.length > perServerCount) for (const name of names) deferredNames.add(name);
    }
  }
  return deferredNames;
}

/**
 * Create a ToolDiscoveryPool that defers the RIGHT SUBSET of MCP tools (hybrid rule):
 *  - any server with > `perServerCount` tools → that server's tools are deferred;
 *  - if the combined MCP count > `aggregateCount` → defer everything.
 * Non-deferred (small-server) tools stay fully visible; deferred ones surface via `tool_search`.
 *
 * Returns null when nothing needs deferring (small, non-bulky loadout) — no `tool_search` indirection.
 *
 * @param mcpTools       Full MCP ToolSet (flat, names are `${server}_${tool}`)
 * @param coreToolNames  Names of all core (non-MCP) tools — always visible
 * @param serverNames    Connected MCP server names — used to attribute each tool to its server
 * @param perServerCount
 * @param aggregateCount
 */
export function createToolDiscovery(
  mcpTools: ToolSet,
  coreToolNames: string[],
  serverNames: string[],
  perServerCount: number = DEFAULT_MCP_PER_SERVER_DEFER_COUNT,
  aggregateCount: number = DEFAULT_MCP_AGGREGATE_DEFER_COUNT,
): ToolDiscoveryPool | null {
  const mcpToolNames = Object.keys(mcpTools);
  if (mcpToolNames.length === 0) return null;

  const deferredNames = pickDeferredMcpTools(mcpTools, serverNames, perServerCount, aggregateCount);
  if (deferredNames.size === 0) return null;

  const entries: DiscoverableToolEntry[] = [...deferredNames].map((name) => {
    const t = mcpTools[name] as { description?: string };
    return { name, description: t.description ?? "" };
  });

  const discovered = new Set<string>();

  // Base active list — immutable after creation: core + the non-deferred (small-server) MCP tools +
  // tool_search. Deferred tools stay hidden until surfaced via tool_search.
  const visibleMcpNames = mcpToolNames.filter((name) => !deferredNames.has(name));
  const baseActiveNames = coreToolNames.includes(TOOL_NAME_TOOL_SEARCH)
    ? [...coreToolNames, ...visibleMcpNames]
    : [...coreToolNames, ...visibleMcpNames, TOOL_NAME_TOOL_SEARCH];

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

/**
 * Deferred-tool names referenced by a `tool-call` in the messages being sent. On the activeTools path
 * these MUST stay in `activeTools`, else the provider sees a tool_use for a tool absent from the current
 * tools param — a cross-turn bug: a tool discovered + called in a prior turn would otherwise drop out
 * when this turn's fresh discovery pool starts empty. Feed the result into `pool.discover()` so the set
 * never shrinks below what history references. Scans the (post-compaction) messages actually sent, so it
 * self-heals across turns and never re-adds a reference compaction has already removed.
 */
export function referencedDeferredToolNames(messages: ModelMessage[], pool: ToolDiscoveryPool): string[] {
  const deferred = new Set(pool.deferred.map((e) => e.name));
  if (deferred.size === 0) return [];
  const out: string[] = [];
  for (const m of messages) {
    if (m.role !== "assistant" || !Array.isArray(m.content)) continue;
    for (const part of m.content) {
      if (part.type === "tool-call" && deferred.has(part.toolName)) out.push(part.toolName);
    }
  }
  return out;
}
