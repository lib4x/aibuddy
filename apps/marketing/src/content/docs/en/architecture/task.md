---
title: Subagents
description: The task tool spawns isolated child agents for parallel subtask delegation with usage tracking
lang: en
order: 14
---

## Overview

The `task` tool enables the agent to **spawn ephemeral subagents** that execute subtasks autonomously and deliver a
structured set of file artifacts. Each subagent is **chrooted** into its own `.tasks/{toolCallId}/` directory under the
parent workspace and **does not** inherit conversation history, runtime state, or write access outside its scope. This
enables safe, parallel execution of independent work streams without context bloat in the orchestrator thread.

The tool resides in `@zapvol/backend/src/agent/tools/task.tool.ts`.

---

## Architecture

![task Subagent Delegation Flow](/docs/images/task-subagent-flow.svg)

### Delegation Flow

1. **Spawn** — Orchestrator calls `task({ subagent_type, description, prompt })` to launch a subagent
2. **Chroot** — A `createScopedSandbox(parent, ".tasks/{toolCallId}")` wraps the parent sandbox; the subagent sees `/`
   as its root
3. **Run** — Subagent executes autonomously with its own tool set, step limit, and the dedicated `TASK_PROMPT`
4. **Deliver** — Subagent writes file artifacts and calls `complete({ summary, paths })` (the stop tool) to package
   delivery
5. **Translate** — `task` tool extracts the `complete` invocation, translates artifact paths from subagent view back to
   parent workspace absolute paths
6. **Return** — Orchestrator receives `{ summary, artifacts[], skipped?, status, steps }` and can `read_file` any
   artifact directly

Multiple subagents can run **in parallel** when their tasks are independent. Files persist under `.tasks/` for the
lifetime of the parent task's sandbox, so the orchestrator can re-read them at any later step.

### Context Isolation

The subagent receives a **fresh `ZapvolContext`** that inherits only environment data, with the sandbox replaced by a
scoped wrapper:

| Inherited                   | Not inherited                          |
| --------------------------- | -------------------------------------- |
| `taskId`, `userId`          | Conversation history                   |
| Scoped `sandbox` (chrooted) | Real parent sandbox (only the wrapper) |
| `workspace = "/"` (virtual) | Real workspace path                    |
| `timezone`                  | `todos`, `reminders`                   |
|                             | `writer` (parent-only stream channel)  |
|                             | `subagentDefs` (no nesting)            |

Consequences:

- Subagents cannot ask the user questions (`ask_user_question` and `confirm` are excluded by `SUBAGENT_EXCLUDED_TOOLS`)
- Subagents cannot spawn further subagents (`task` is also excluded — no recursion)
- Subagents cannot read or write outside their `.tasks/{toolCallId}/` scope (enforced by `createScopedSandbox`, not just
  by prompt)
- Subagents use the `TASK_PROMPT` system prompt, not `MAIN_PROMPT` — selected via `kind: "subagent"` in
  `agentFactory.create()`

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
of available types with descriptions; `description` is a short label and `prompt` carries the actual delegation:

```typescript
const dynamicTaskInputSchema = z.object({
  subagent_type: z
    .enum(agentTypes as [string, ...string[]])
    .describe(`The type of subagent to spawn. Available types:\n${descriptions}`),
  description: z.string().max(80).describe("Short label (3-7 words) for UI display and logs. Not the task itself."),
  prompt: z
    .string()
    .describe(
      "Self-contained task delegation. Must include goal, all required context (subagent has no conversation " +
        "history), expected output / file deliverables, and scope boundaries.",
    ),
});
```

`description` and `prompt` are deliberately separate: the short label is what the UI surfaces in the task card title and
what the execution log records, while the `prompt` is the long-form delegation that the subagent actually receives as
its first user message.

---

## Output Shape

The tool returns a structured `TaskOutput`:

```typescript
interface TaskOutput {
  summary: string; // From complete({ summary }) — falls back to stream.text if subagent never called complete
  artifacts: Artifact[]; // Files validated by complete; paths translated back to parent workspace
  skipped?: SkippedPath[]; // Paths the subagent claimed but the complete tool failed to validate
  status: "completed" | "aborted" | "error";
  steps: number;
}

interface Artifact {
  path: string; // Absolute path in the parent workspace (e.g. /workspace/.tasks/abc/output/foo.md)
  size: number;
  fsType: "file" | "directory" | "symlink";
  modifiedAt?: string;
}
```

The `compact()` of the task tool keeps `summary`, `status`, and the artifact path/size/fsType — even after compaction
the orchestrator can still resolve and re-read every delivered file.

---

## Execution

1. **Validate** — Resolve `SubagentDefinition` by type; throw if unknown
2. **Build scoped sandbox** — `createScopedSandbox(ctx.sandbox, ".tasks/{toolCallId}")`
3. **Create subContext** — Fresh `ZapvolContext` with the scoped sandbox and `workspace = "/"`
4. **Build agent** — `agentFactory.create({ kind: "subagent", ... })` selects `TASK_PROMPT` and the resolved tool set
5. **Stream** — `subagent.stream()` with the `prompt` field as the single user message
6. **Forward output** — Each UI chunk is forwarded to the client via `DataPartEvent.TOOL_STREAM` for live progress
7. **Extract `complete` invocation** — Walk `stream.steps` for the final `complete` tool call/result
8. **Translate paths** — Convert artifact paths from subagent view (chrooted) back to parent workspace absolute paths
9. **Track** — Push `SubagentExecution` record to `context.subagentExecutions` for billing
10. **Return `TaskOutput`** — orchestrator can immediately `read_file` any artifact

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

**Good `prompt`**: Clear goal, complete context (the subagent has no conversation history), explicit file deliverables
(the subagent will return them through `complete`), and scope boundaries.

**Bad `prompt`**: Vague goals, references to "what we discussed" (invisible to subagent), no output specification.

---

## Why Files, Not Inline Text

Earlier versions of `task` returned the subagent's final `stream.text` as the result. This created two problems:

1. **Context bloat** — long subagent outputs (reports, code, analysis) ballooned the orchestrator's context every time
   `task` was called.
2. **Lossy compaction** — when context compression dropped the inline result, the deliverable was gone.

The current design separates _signal_ from _artifact_: the orchestrator's context only carries `summary` plus path
pointers. The actual deliverables live as files under `.tasks/{toolCallId}/`, persistent for the parent task's lifetime,
and the orchestrator pulls them in on demand via `read_file`. This mirrors how Claude Code's Read/Write tools let it
operate over arbitrarily large codebases without exhausting context.
