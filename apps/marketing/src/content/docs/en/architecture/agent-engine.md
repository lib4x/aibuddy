---
title: Agent Engine
description:
  Overview of the ReAct-style agent execution engine — execution loop, state machine, and subsystem architecture
lang: en
order: 2
---

## Overview

The agent system implements a **ReAct-style execution loop** (Reason + Act) — a well-established pattern in LLM agent
architectures where the model alternates between reasoning about the current state and taking actions via tool calls.
Unlike stateless chat completions, the agent maintains a persistent context across multiple tool-call rounds, applies
automatic context compression as the conversation grows, and streams intermediate results to the client in real-time.

All agent logic resides in `@zapvol/backend/src/agent/` and runs identically on both the web server (via SSE — default —
or WebSocket; see
[Streaming Architecture → Task Transport](/docs/en/architecture/streaming#task-transport--sse-default-vs-websocket-opt-in))
and the desktop app (via IPC). The platform boundary does not cross the agent — it sits entirely in the shared backend
layer.

### Subsystem Map

The agent engine is composed of several subsystems, each documented in its own page:

| Subsystem              | Description                                                                                    | Deep Dive                                                   |
| ---------------------- | ---------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| Sandbox                | Multi-provider execution environment — Node / Daytona / E2B + capability filtering             | [Sandbox →](/docs/en/architecture/sandbox)                  |
| Prompt System          | 4-layer prompt assembly (policy → memory → tools → environment)                                | [Prompt System →](/docs/en/architecture/prompt-system)      |
| Tool Registry          | Self-describing tool configs with capability filtering, compaction hooks, dynamic MCP dispatch | [Tool Registry →](/docs/en/architecture/tools)              |
| MCP Integration        | Model Context Protocol runtime tool bridging + credential scoping                              | [MCP Integration →](/docs/en/architecture/mcp)              |
| Context Compaction     | Three-tier progressive compression (round degradation → tool truncation → LLM summarization)   | [Context Compaction →](/docs/en/architecture/compaction)    |
| Memory System          | Cross-session persistent memory — explicit save + background auto-extraction                   | [Memory System →](/docs/en/architecture/memory-system)      |
| Streaming Architecture | Data part protocol + dual transport (SSE default / WebSocket opt-in) + Redis-backed SSE resume | [Streaming Architecture →](/docs/en/architecture/streaming) |
| Planning               | `write_todos` planning tool with server-side invariant enforcement                             | [Planning →](/docs/en/architecture/write-todos)             |
| Skill Loading          | `view_skill(name, path?)` on-demand SKILL.md / L3 resource loading per agentskills.io spec     | [Skill Loading →](/docs/en/architecture/load-skill)         |
| Subagents              | `task` tool spawning isolated subagents for parallel delegation                                | [Subagents →](/docs/en/architecture/task)                   |
| Agent Team             | Multi-agent collaboration — shared todo list, member messaging, Team Card UI                   | [Agent Team →](/docs/en/architecture/agent-team)            |

The sections that follow are organized in three groups: **inputs to the model** (prompt, tools, MCP, skills), **state
management** (memory, compaction), and **output** (streaming).

> **Orchestrator-level subsystems** — [Background Job Queue](/docs/en/architecture/background-jobs) (post-stream
> billing, summaries, memory extraction) is managed by the
> [Task Orchestrator](/docs/en/architecture/task-orchestration), not the engine.

For how the agent system maps to the conceptual framework in
[Harness Engineering](/docs/en/harness-engineering/overview), see
[Architecture Overview → Agent System in Context](/docs/en/architecture/overview#agent-system-in-context).

---

## Engine entry point: `runAgentStream`

![Agent Execution Flow](/docs/images/agent-execution-flow.svg)

The engine's sole entry point is `runAgentStream(params)`. The caller — the server's
[Task Orchestrator](/docs/en/architecture/task-orchestration) or the desktop agent handler — is responsible for
assembling parameters (message history, `CompactionCheckpoint`, sandbox, MCP tools, etc.) and consuming the result. The
engine itself never touches the DB, locks, credits, or SSE transport — it only takes messages, runs the ReAct loop, and
returns a stream.

Four internal steps:

1. **Prepare initial messages** (`prepareInitialMessages`) — Based on the `CompactionCheckpoint`, performs three-layer eager
   restoration (round status recovery → tool truncation restoration → stage summary restoration), outputting LLM-ready
   `ModelMessage[]` + runtime Cr candidate pool `roundReplacements`.
2. **Build agent** (`agentFactory.create`) — Assembles model +
   [4-layer system prompt](/docs/en/architecture/prompt-system) + tool set + `prepareStep` callback. `prepareStep` runs
   before each LLM call: executes [three-tier compaction](/docs/en/architecture/compaction), injects reminders, sets
   cache control.
3. **Stream execution** (`agent.stream`) — Vercel AI SDK's `ToolLoopAgent` drives the ReAct loop: LLM generates → tool
   executes → result appended → generation continues, until the model calls `complete` or hits the step limit.
   `onStepFinish` accumulates token usage after each step.

> **AI SDK internals**: `prepareStep`'s message reference semantics, two-layer `onStepFinish` / `onFinish` firing,
> `stopWhen` default fallback — for the counter-intuitive details, see
> [AI SDK → Runtime Lifecycle](/docs/en/ai-sdk/lifecycle) and
> [Message Reference Model](/docs/en/ai-sdk/message-model).
4. **Return result** — `AgentRunResult { agentStream, stepUsages, captureCheckpoint() }`.
   `captureCheckpoint()` is a module-level closure that snapshots the three compaction indices without pinning
   the stream object graph.

### State machine

The agent engine broadcasts state events via `context.writeTransient()` so the client UI can render progress:

| Phase      | States                            | Description                              |
| ---------- | --------------------------------- | ---------------------------------------- |
| ReAct loop | `generating` ⇄ `executing`        | LLM reasoning ↔ tool execution (repeats) |
| Terminal   | `completed` / `error` / `aborted` | Final state                              |

The `generating ⇄ executing` cycle is the ReAct core — the LLM alternates between producing text and invoking tools
until it signals completion or reaches the step limit.

> **Note**: The setup states (`agent_building` / `mcp_connecting` / `agent_running`) are emitted by the
> [Task Orchestrator](/docs/en/architecture/task-orchestration)'s stream setup phase, not by the engine itself.

---

## 4-Layer Prompt System

![4-Layer Prompt System](/docs/images/agent-prompt-layers.svg)

The system prompt is assembled from four layers, each with a distinct owner, lifecycle, and token budget:

| Layer                      | Content                                                                 | Token budget                    |
| -------------------------- | ----------------------------------------------------------------------- | ------------------------------- |
| **L1 — System Policy**     | Agent role, policy precedence (P0–P3), workflow rules, output standards | Fixed ~1,500–3,000              |
| **L2 — Memory / Context**  | Message history + round compaction summaries                            | Elastic — managed by compaction |
| **L3 — Tool Instructions** | Per-tool usage guidance, skill metadata, MCP tool schemas               | Proportional to tool count      |
| **L4 — Environment**       | Workspace path, sandbox capabilities, timezone, project metadata        | Small fixed < 500               |

Layer 3 is assembled dynamically — adding a new tool automatically includes its usage guidance in the prompt. See
[Prompt System](/docs/en/architecture/prompt-system) for the assembly pipeline, cache control strategy, and token
budgeting details.

---

## Tool Registry

The tool system is built around a **registry pattern** with self-describing configs. Each `ServerToolConfig`
encapsulates tool creation, prompt generation, output compression, and client stream reduction in a single object. Tools
are registered at startup via `initToolRegistry()`.

Key capabilities:

- **Tool groups** — A single config produces multiple named tools (e.g., filesystem → 6 tools)
- **Capability filtering** — Tools declare required sandbox capabilities; unavailable tools are silently excluded
- **Dynamic MCP dispatch** — Runtime-discovered `mcp_*` tools use a Proxy trap for compaction routing

See [Tools](/docs/en/architecture/tools) for the full interface, tool categories, compaction hooks, and a guide for
adding new tools.

---

## MCP Integration

[Model Context Protocol](https://modelcontextprotocol.io/) servers extend the agent with third-party tools at runtime —
no code deployment required. The MCP tool provider bridges external tool schemas into the Vercel AI SDK ToolSet, making
them callable by the LLM alongside built-in tools:

1. **Registration** — User configures an MCP server via the UI (server name, transport: stdio/SSE/HTTP, optional
   encrypted credentials)
2. **Discovery** — On agent startup, the provider connects to each registered server and enumerates available tools with
   their JSON schemas
3. **Credential injection** — Encrypted credentials (stored via the `KeyEncryption` infrastructure interface) are
   decrypted and injected into the transport headers at connection time
4. **Tool bridging** — Discovered MCP tools are merged into the AI SDK ToolSet alongside built-in tools, with `mcp_`
   name prefixes to avoid collisions
5. **Transparent execution** — The LLM invokes MCP tools identically to built-in tools; the provider handles transport,
   serialization, and error mapping

Two credential scopes govern visibility:

| Scope        | Storage                                                | Visibility                |
| ------------ | ------------------------------------------------------ | ------------------------- |
| **Platform** | Dedicated credentials table, managed by administrators | All users on the platform |
| **User**     | Encrypted inline within the user's MCP server record   | Owner only                |

---

## Skills Integration

Skills extend the agent's domain knowledge through a **progressive disclosure** model: the agent sees lightweight L1
metadata (name + description, ~100 tokens each) for all available skills in its system prompt, and loads full L2
instructions on demand via the `view_skill(name, path?)` tool — `path` omitted reads `SKILL.md` (L2 instructions),
`path` present reads an L3 resource file. This keeps the baseline prompt small while making arbitrarily deep knowledge
available when needed.

See [Agent Skills Overview](/docs/en/agent-skills/overview) for the specification, progressive disclosure model, and
design patterns.

---

## Memory System

The Agent maintains cross-session memory through a **Memory Sandbox** — a persistent instance separate from per-task
sandboxes. Memories are stored as `.md` files with YAML frontmatter at `~/zapvol-sandbox/.memory/{userId}/`, operated
through the `ISandbox` interface.

**Dual-channel write (mutually exclusive):**

- **Explicit** — Agent calls `save_memory` tool (when user says "remember this", corrects an approach)
- **Automatic** — `onFinish` callback fire-and-forget calls `extractMemories()`, using a lightweight model to analyze
  recent conversation

**Read injection:**

- **Startup** — `MEMORY.md` index injected into system prompt (L2 memory layer)
- **Runtime** — Agent calls `recall_memory` tool for keyword-based search

Four memory types: `user` (preferences/role), `feedback` (corrections/confirmations), `project` (project context),
`reference` (external resources). See [Memory System](/docs/en/architecture/memory-system) for storage architecture,
tool parameters, extraction flow, and security.

---

## Context Compaction

![Context Compaction](/docs/images/agent-compaction.svg)

A 20-step agent run can easily reach 100K+ tokens. The compaction system manages this through **three-tier progressive
compression**:

| Tier       | Strategy                                           | Cost                  |
| ---------- | -------------------------------------------------- | --------------------- |
| **Tier 0** | Swap raw rounds for pre-computed `RoundSummary`    | O(1) — zero LLM cost  |
| **Tier 1** | Per-tool semantic truncation via `compact()` hooks | O(n) — per-tool hooks |
| **Tier 2** | LLM-generated structured summary + R2 offload      | O(n) + LLM call       |

Each tier engages only if the previous one freed insufficient tokens. The last tool output is always preserved intact.
See [Context Compaction](/docs/en/architecture/compaction) for the algorithm walkthrough, per-tool truncation
strategies, and offloading mechanics.

---

## Streaming Architecture

The Vercel AI SDK's standard streaming protocol is extended with custom **data part events** (`agent-init`,
`agent-state`, `notification`, `title-update`, `tool-stream`) that carry agent metadata alongside the content stream.

For long-running agent tasks, a **Redis-backed resumable SSE** protocol ensures clients can reconnect and receive full
history replay without re-execution. Each listener maintains a serialized Promise chain guaranteeing strict FIFO
delivery.

See [Streaming Architecture](/docs/en/architecture/streaming) for the data part protocol, resumable SSE mechanics, and
Promise chain ordering guarantees.
