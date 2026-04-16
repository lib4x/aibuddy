---
title: Tool Registry
description:
  Self-describing tool configs with capability filtering, compaction hooks, dynamic MCP dispatch, and a guide for adding
  new tools
lang: en
order: 6
---

## Overview

The tool system is built around a **registry pattern** where each tool (or tool group) is described by a
`ServerToolConfig`. This single config encapsulates everything the system needs: how to create the AI SDK tool
definitions, how to describe the tool in the prompt, how to compress its output for context management, and how to
reduce its output for the client stream.

All tool logic resides in `@zapvol/backend/src/agent/tools/`. The registry itself is in `tools/index.ts`.

---

## ServerToolConfig Interface

```typescript
export interface ServerToolConfig {
  name: string;
  requiredCapabilities?: (keyof SandboxCapabilities)[];

  createTools(context: ZapvolContext): Promise<ToolSet>; // Produce AI SDK tool definitions
  prompt(context: ZapvolContext): Promise<string>; // Generate L3 usage guidance text
  compact?(toolName: string, input, output, hint): CompactResult; // Compress for context management
  toClientOutput?(toolName: string, output): unknown; // Reduce for client stream
}
```

| Method             | When called          | Purpose                                                                  |
| ------------------ | -------------------- | ------------------------------------------------------------------------ |
| `createTools()`    | Agent startup        | Returns AI SDK tool definitions with Zod schemas and `execute` functions |
| `prompt()`         | Prompt assembly (L3) | Returns usage guidance text included in the system prompt                |
| `compact()`        | Compaction Tier 1    | Domain-specific output compression — preserves semantic structure        |
| `toClientOutput()` | Stream output        | Reduces verbose tool output for the client UI (smaller payloads)         |

---

## Registration

Tools are registered at application startup by `initToolRegistry()`, which calls `toolRegistry.register()` for each tool
and `toolRegistry.registerNameMappings()` to map individual tool names back to their config key. This mapping is used by
`toolRegistry.getConfigByName()` to route compaction, output reduction, and prompt calls to the correct config.

---

## Tool Categories

### Flow Control

Core tools that manage the agent's execution flow:

| Tool                | Purpose                                                                                    |
| ------------------- | ------------------------------------------------------------------------------------------ |
| `ask_user_question` | Pause execution and request user input                                                     |
| `complete`          | Signal task completion and stop the agent loop                                             |
| `confirm`           | Request explicit user confirmation before proceeding                                       |
| `write_todos`       | Create and manage a planning todo list ([detailed doc](/docs/en/architecture/write-todos)) |

### System

Environment-capability tools that interact with the sandbox:

| Tool                 | Purpose                                                                             |
| -------------------- | ----------------------------------------------------------------------------------- |
| `filesystem` (group) | `ls`, `read_file`, `write_file`, `edit_file`, `glob`, `grep` — full file operations |
| `execute`            | Shell command execution in the sandbox                                              |
| `tavily_search`      | Web search via Tavily API                                                           |
| `exa_people_search`  | People search via Exa API                                                           |
| `exa_company_search` | Company search via Exa API                                                          |
| `tool_search`        | Discover and activate deferred MCP tools on demand ([details below](#tool-search))  |

### Advanced

Higher-level reasoning and orchestration tools:

| Tool             | Purpose                                                                                                            |
| ---------------- | ------------------------------------------------------------------------------------------------------------------ |
| `reflect`        | Internal reasoning step — lets the model think without producing user-visible output                               |
| `task`           | Subagent spawning (experimental) — delegates subtasks to specialized agents                                        |
| `load_skill`     | Load full L2 skill instructions on demand from the skill registry                                                  |
| `memory` (group) | `save_memory` + `recall_memory` — cross-session persistent memory ([details](/docs/en/architecture/memory-system)) |

---

## Capability Filtering

Not all sandboxes support all operations. Each tool config declares its required capabilities via
`requiredCapabilities`. At agent startup, the registry checks that all required capability flags are satisfied — tools
whose requirements aren't met are silently excluded.

This filtering is transparent to the LLM — it never sees tools it cannot use, eliminating "tool not available" runtime
errors. For example, a cloud sandbox without filesystem access simply won't expose the filesystem tools.

---

## Compaction Hooks

Each tool can define a `compact()` method for domain-specific compression during
[Tier 1 compaction](/docs/en/architecture/compaction). This is deliberately _not_ generic — truncating JSON mid-key
produces invalid output that confuses the LLM. Instead, each tool knows its own output structure:

| Tool            | Compaction strategy                                                                 |
| --------------- | ----------------------------------------------------------------------------------- |
| `read_file`     | Retain first/last N lines, replace middle with `[... {count} lines omitted ...]`    |
| `write_file`    | Compress written content value, preserve file path, size, and operation metadata    |
| `grep`          | Sample representative matches from each file, append `{total} total matches`        |
| `execute`       | Truncate stdout/stderr to token budget, always preserve exit code                   |
| `save_memory`   | Keep saved flag and message, strip full content                                     |
| `recall_memory` | Keep memoryCount and message, strip full memory content                             |
| MCP tools       | Generic JSON value truncation via Proxy fallback (keys preserved, values shortened) |

### Full Data Offloading

Before compaction, the full tool input/output is offloaded to external storage (Cloudflare R2 or local filesystem). A
reference path is included in the compacted output so the agent can retrieve the original data via `read_file` if needed
later:

```
_compacted: "Content has been compacted. Full data saved to: /offload/tc_1.json. Use read_file to retrieve if needed."
```

---

## Dynamic MCP Tool Dispatch

MCP tools are discovered at runtime — their names (`${serverName}_${toolName}`) are not known at registration time. The
compactor registry uses a **Proxy trap** to fall back unknown tool names to the MCP compactor:

```typescript
return new Proxy(staticCompactors, {
  get(target, prop: string) {
    if (prop in target) return target[prop];
    // Not a core tool → MCP tool (namespaced as serverName_toolName)
    return (input, output, hint) => mcpCompact(prop, input, output, hint);
  },
});
```

This keeps the compaction system extensible without requiring MCP servers to register custom compactors.

---

## Tool Search

When many MCP servers are connected, their combined tool schemas can consume a significant portion of the context
window. The `tool_search` system defers MCP tool schemas to save tokens, using the Vercel AI SDK's `activeTools`
filtering to control which tools are visible to the model at each step.

### How It Works

1. **Threshold check** — At agent startup, the system estimates total MCP tool schema tokens. If they exceed 10% of the
   model's context window, a `ToolDiscoveryPool` is created and deferral is activated.

2. **activeTools filtering** — In `prepareStep`, only core tools + `tool_search` + previously discovered tools are
   listed in `activeTools`. The AI SDK removes unlisted tool schemas from the API request, saving tokens.

3. **Discovery** — The model sees a prompt listing all deferred tool names with one-line descriptions. It calls
   `tool_search` with keywords to discover relevant tools. Matched tools are added to the discovered set.

4. **Activation** — On the next LLM step, `prepareStep` includes newly discovered tools in `activeTools`. The model can
   now call them normally.

### Architecture

```
Agent Construction: ToolSet = { ...coreTools, tool_search, ...allMcpTools }
                                                              ↑ all present but gated

prepareStep (each LLM call):
  activeTools = [...coreToolNames, "tool_search", ...discovered]
  → only these schemas sent to API

tool_search.execute({ query: "gmail" }):
  → match against deferred entries → pool.discover(matchedNames)
  → next prepareStep includes them in activeTools
```

### Key Components

| Component           | Location                          | Purpose                                                 |
| ------------------- | --------------------------------- | ------------------------------------------------------- |
| `ToolDiscoveryPool` | `agent/tool-discovery.ts`         | Stateful pool tracking deferred and discovered tools    |
| `tool_search` tool  | `agent/tools/tool-search.tool.ts` | ServerToolConfig for keyword-based tool discovery       |
| `prepareStep`       | `agent/agent-stream.ts`           | Returns `activeTools` based on pool state               |
| Pool creation       | `task-orchestrator.ts`            | Creates pool after MCP connection if threshold exceeded |

### Behavior When Inactive

Below the 10% threshold, `createToolDiscovery` returns `null` and `tool_search`'s `createTools()` returns `{}`. No
`activeTools` filtering occurs — all tools are visible normally. The feature is completely transparent when not needed.

---

## Adding a New Tool

To add a new tool to the agent system:

1. **Create the tool config** — `@zapvol/backend/src/agent/tools/{name}.tool.ts`

```typescript
export const myToolServerConfig: ServerToolConfig = {
  name: "my_tool",
  requiredCapabilities: ["execute"], // Optional — omit if no sandbox features needed

  async createTools(context: ZapvolContext): Promise<ToolSet> {
    return {
      my_tool: tool({
        description: "What this tool does",
        parameters: z.object({
          /* ... */
        }),
        execute: async (input) => {
          /* ... */
        },
      }),
    };
  },

  async prompt(context: ZapvolContext): Promise<string> {
    return "## my_tool\nUsage guidance for the LLM...";
  },

  compact(toolName, input, output, hint) {
    // Domain-specific compression — return { input?, output? } or undefined
  },

  toClientOutput(toolName, output) {
    // Reduce output for client stream
  },
};
```

2. **Register** — Add `toolRegistry.register(myToolServerConfig)` to `init-tools.ts`.

3. **Include in tool keys** — Add to `ALL_TOOL_KEYS` or the agent's tool key list.

The tool will automatically be included in capability filtering, prompt assembly (L3), compaction, and client stream
output reduction.
