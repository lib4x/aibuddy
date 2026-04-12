---
title: task Tool (Subagent)
description: Subagent spawning — isolated child agents for parallel subtask delegation with usage tracking
lang: en
order: 10
---

## Overview

The `task` tool enables the agent to **spawn ephemeral subagents** that execute subtasks autonomously and return a
single result. Each subagent is fully isolated — it inherits the sandbox and workspace but not the conversation history
or runtime state. This enables parallel execution of independent work streams.

The tool is currently **experimental** and resides in `@zapvol/backend/src/agent/tools/task.tool.ts`.

---

## Architecture

![task Subagent Delegation Flow](/docs/images/task-subagent-flow.svg)

### Delegation Flow

1. **Spawn** — Orchestrator calls `task(type, description, instructions)` to launch a subagent
2. **Run** — Subagent executes autonomously with its own tool set and step limit
3. **Return** — Subagent produces a single `{ result }` string
4. **Reconcile** — Orchestrator synthesizes subagent results into the main thread

Multiple subagents can run **in parallel** when their tasks are independent.

### Context Isolation

The subagent receives a **fresh `ZapvolContext`** that inherits only environment data:

| Inherited               | Not inherited               |
| ----------------------- | --------------------------- |
| `taskId`, `userId`      | Conversation history        |
| `sandbox` instance      | `todos`, `reminders`        |
| `workspace`, `timezone` | `writer` (stream events)    |
|                         | `subagentDefs` (no nesting) |

This means subagents cannot ask the user questions, cannot see prior conversation, and cannot spawn their own subagents.

---

## SubagentDefinition

Subagent types are **resolved by the business layer** from database agent records + tier config, then injected into
`ZapvolContext.subagentDefs`. The tool reads these definitions at runtime.

Each definition contains everything `agentFactory.create()` needs:

| Field            | Purpose                                                              |
| ---------------- | -------------------------------------------------------------------- |
| `type`           | Slug used as enum value (e.g., "general", "research", "coding")      |
| `description`    | Human-readable — the LLM uses this to choose which subagent to spawn |
| `modelId`        | Resolved model for this subagent (from tier config)                  |
| `maxSteps`       | Step limit                                                           |
| `stopConditions` | When to stop                                                         |
| `toolKeys`       | Available tools for this subagent                                    |
| `instructions`   | Agent-specific instructions (from DB)                                |

If no `subagentDefs` are injected, the `task` tool is not registered — the LLM never sees it.

---

## Dynamic Schema

The tool input schema is **built dynamically** from available definitions. The `subagent_type` parameter becomes an enum
of available types with descriptions:

```typescript
const dynamicTaskInputSchema = z.object({
  subagent_type: z
    .enum(agentTypes as [string, ...string[]])
    .describe(`The type of subagent to spawn. Available types:\n${descriptions}`),
  description: z.string().describe("A clear, unambiguous task description that can be fully delegated"),
  instructions: z.string().optional().describe("Optional additional instructions or constraints"),
});
```

This gives the LLM a typed menu of available subagent types with their descriptions.

---

## Execution

1. **Validate** — Resolve `SubagentDefinition` by type; throw if unknown
2. **Create context** — Fresh `ZapvolContext` with inherited environment
3. **Build agent** — `agentFactory.create()` with definition's model, tools, and instructions
4. **Stream** — `subagent.stream()` with the delegation as a single user message
5. **Forward output** — Each UI chunk is forwarded to the client via `DataPartEvent.TOOL_STREAM` for live progress
   rendering
6. **Collect result** — Gather final text, usage, and step count
7. **Track** — Push `SubagentExecution` record to `context.subagentExecutions` for billing

### Usage Tracking

Each subagent run is recorded as a `SubagentExecution`:

| Field                       | Purpose                                 |
| --------------------------- | --------------------------------------- |
| `def`                       | Which subagent definition was used      |
| `toolCallId`                | Links to the parent tool call           |
| `steps`                     | How many LLM steps the subagent took    |
| `usage`                     | Token consumption (input + output)      |
| `status`                    | `"completed"` / `"error"` / `"aborted"` |
| `startedAt` / `completedAt` | Duration measurement                    |

The business layer uses these records for credit billing — subagent token consumption counts toward the parent task's
usage.

---

## Delegation Guidance

The tool's prompt includes structured guidance for writing effective delegations:

**When to delegate**: Complex multi-step tasks, independent work that benefits from parallelization, heavy reasoning
that would bloat the orchestrator thread.

**When NOT to delegate**: Trivial tasks (a few tool calls), tasks that don't reduce complexity, or where splitting adds
latency without benefit.

**Good delegation**: Clear goal, complete context (the subagent has no conversation history), explicit output format,
and scope boundaries.

**Bad delegation**: Vague goals, references to "what we discussed" (invisible to subagent), no output format
specification.
