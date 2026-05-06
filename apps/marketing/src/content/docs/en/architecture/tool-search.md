---
title: Tool Search
description:
  Deferred MCP tool schemas discovered on demand — threshold-gated activeTools filtering that keeps the prompt small
  when many MCP servers are connected
lang: en
order: 8
---

## Overview

When an agent connects to many MCP servers, their combined tool schemas can consume a significant portion of the context
window before a single user message is sent. A full-tier configuration with dozens of MCP tools easily pushes **L2 Tool
Instructions** past 10% of the window, eating budget that L3 (memory, conversation, tool I/O) needs.

The `tool_search` system solves this with a **threshold-gated deferral**: schemas for MCP tools stay registered with the
AI SDK, but are hidden from each outbound API request via `activeTools` filtering. The model sees a condensed listing in
the prompt and calls `tool_search` to activate the specific tools it needs.

Implementation: `@zapvol/backend/src/agent/tool-discovery.ts` (pool),
`@zapvol/backend/src/agent/tools/tool-search.tool.ts` (tool), `packages/backend/src/agent/agent-stream.ts`
(`prepareStep` integration).

---

## Why a dedicated mechanism

Three constraints force this design:

1. **AI SDK registration is static** — `ToolSet` is passed once to the agent factory. Adding tools later would require
   tearing down and rebuilding the model call stack.
2. **Per-step filtering is free** — Vercel AI SDK's `activeTools` parameter accepts a list of names per call and strips
   unlisted schemas from the request body. No re-registration needed.
3. **Discoverability must survive compaction** — the deferred listing is part of the system prompt (L3), not the
   conversation, so [compaction](/docs/en/architecture/compaction) doesn't erase the tool catalog mid-round.

The result is a soft-gated model of tool availability — all tools are technically present, but the model only sees those
in `activeTools` at each step.

---

## Lifecycle

![Tool Search lifecycle](/docs/images/tool-search-flow.svg)

### 1. Threshold check

At `runAgentStream` setup, [task-orchestrator](/docs/en/architecture/task-orchestration) calls:

```typescript
const pool = createToolDiscovery(mcpTools, coreToolNames, agentConfig.contextWindow);
if (pool) context.toolDiscovery = pool;
```

`createToolDiscovery` estimates the MCP schema token cost (js-tiktoken, chars/4 fallback). If it's **at or below
`contextWindow × 0.10`**, it returns `null` — the feature is completely inert and every tool schema goes to the API as
normal. Only when MCP schemas genuinely threaten L2 budget does the pool get created.

### 2. `prepareStep` applies `activeTools`

Every LLM call passes through `prepareStep` in `agent-stream.ts`. When a pool exists:

```typescript
const pool = ctx.toolDiscovery;
const activeTools = pool?.active ? pool.getActiveToolNames() : undefined;
return {
  messages: applyCacheControl(preparedMessages, model),
  ...(hasIncompleteTodos && { toolChoice: "required" }),
  ...(activeTools && { activeTools }),
};
```

`getActiveToolNames()` returns `[...coreToolNames, "tool_search", ...discovered]` — the AI SDK removes every other
schema from the outbound request. A cached list is rebuilt only when `pool.discover()` adds new names.

> `activeTools` is one of several fields `prepareStep` can return — it only filters, never adds (the tool set is fixed
> at L1/L2). For the complete list of overridable fields and their semantics, see
> [AI SDK → prepareStep Semantics](/docs/en/ai-sdk/prepare-step).

### 3. Model reads the deferred listing

`tool_search`'s `prompt()` injects a catalog into **L3 Tool Instructions**:

```
### Deferred MCP Tools: `tool_search`

Some MCP tools are deferred to save context. Use `tool_search` to discover and activate them before use.

#### Available Deferred Tools

- `gmail_send_email`: Send an email via Gmail
- `gmail_list_messages`: List recent messages from a Gmail mailbox
- `linear_create_issue`: Create an issue in Linear
- ...
```

Descriptions are truncated to 80 characters to cap the listing's total size. The model scans the catalog and issues a
keyword query.

### 4. `searchTools` scores and discovers

`tool_search.execute({ query, max_results })` runs a lightweight scorer:

| Signal                       | Score |
| ---------------------------- | ----- |
| Query token in full haystack | `+1`  |
| Query token in tool name     | `+2`  |

Top `max_results` (default 5) are returned, and their names are appended to `pool.discovered` (a `Set`). The cached
`activeTools` list is invalidated; the next `prepareStep` rebuilds it.

Name matches get double weight because MCP tools use a `serverName_toolName` convention — matching `gmail` in the name
is a much stronger signal than matching it in prose.

### 5. Next step activates the tools

On the subsequent LLM call, `activeTools` now contains the newly discovered names, so the AI SDK attaches their schemas
to the request. The model invokes them directly — no further `tool_search` needed for the same tool within the round.

---

## Pool state and caching

```typescript
interface ToolDiscoveryPool {
  readonly deferred: ReadonlyArray<DiscoverableToolEntry>;
  readonly discovered: ReadonlySet<string>;
  readonly coreToolNames: readonly string[];
  readonly active: boolean;
  discover(names: string[]): void;
  getActiveToolNames(): string[];
}
```

`getActiveToolNames()` is called once per LLM step but the result rarely changes — most steps don't invoke
`tool_search`. The implementation caches the full array and invalidates it only when `discover()` adds at least one new
name:

```typescript
discover(names: string[]) {
  let changed = false;
  for (const n of names) {
    if (!discovered.has(n)) {
      discovered.add(n);
      changed = true;
    }
  }
  if (changed) cachedActiveNames = null;
}
```

The base list `[...coreToolNames, "tool_search"]` is pre-computed at pool creation; recomputation only concatenates the
discovered tail. This matters because `prepareStep` runs inside the hot path of every model call.

---

## Ephemerality

Pool state lives inside a single `runAgentStream` invocation:

- It is **not** persisted to the task record.
- It is **not** shared across rounds. A new round (next user message on the same task) creates a fresh pool.
- The model typically re-discovers the same tools in the next round because the prior `tool_call` / `tool_result`
  messages remain in history, strongly signaling which tools are relevant.

This keeps the subsystem stateless at the persistence layer — no database column, no migration, no leak between tasks.

---

## Interaction with related systems

| System                                               | Interaction                                                                                                  |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| [Prompt System](/docs/en/architecture/prompt-system) | L2 stays small: only activeTools schemas are serialized. L3 carries the deferred catalog once.               |
| [MCP](/docs/en/architecture/mcp)                     | All MCP tools still register normally; deferral is a view layer over the shared `ToolSet`.                   |
| [Compaction](/docs/en/architecture/compaction)       | `tool_search` defines a `compact()` that keeps `matchCount` + `matchNames` only, dropping `matches` content. |
| [Agent Engine](/docs/en/architecture/agent-engine)   | `prepareStep` is the single integration point — no other agent-stream code touches the pool.                 |
| [Tool Registry](/docs/en/architecture/tools)         | `tool_search` is a `ServerToolConfig` like any other; `createTools()` returns `{}` when inert.               |

---

## Behavior when inactive

Below the 10% threshold, `createToolDiscovery` returns `null`. `tool_search`'s `createTools()` returns `{}` and
`prompt()` returns the empty string, so:

- No `tool_search` tool is registered.
- No deferred catalog appears in L3.
- `prepareStep` omits `activeTools` entirely — the AI SDK uses the full `ToolSet`.

The feature is invisible to the model whenever it isn't needed. This keeps small-MCP and no-MCP agents unaffected.

---

## Tuning

| Knob                        | Where                          | Default | Notes                                                                                            |
| --------------------------- | ------------------------------ | ------- | ------------------------------------------------------------------------------------------------ |
| `thresholdRatio`            | `createToolDiscovery` argument | `0.10`  | Fraction of context window at which deferral activates. Higher = defer less; lower = defer more. |
| `max_results`               | `tool_search` input            | `5`     | Per-query cap. Raise if tools are highly related and the model needs a broader set at once.      |
| Description truncation (80) | `tool-search.tool.ts` constant | `80`    | Keeps the L3 listing bounded. Raise only if tool descriptions are genuinely differentiating.     |

Most deployments should leave these at defaults — the threshold is conservative enough that normal agents never activate
the pool, and aggressive enough that heavy MCP users benefit automatically.
