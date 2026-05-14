---
title: Planning
description:
  The write_todos planning tool with server-side invariant enforcement — execution pipeline, agent streaming
  integration, and frontend rendering
lang: en
order: 13
---

## 1. Overview

`write_todos` is the core planning tool in the Zapvol agent system, enabling the model to decompose complex tasks into
ordered stages and execute them step by step. It is a **full-stack collaborative system**:

- **Server**: Enforces invariants (deduplication, merging, status enforcement, auto-correction) to ensure the todo list
  is always in a valid state
- **Agent streaming layer**: Controls model behavior based on task completion (forces continued tool calls until all
  stages are done)
- **Frontend**: Transforms flat tool call streams into grouped, visually structured task lists

![write_todos End-to-End Workflow](/docs/images/write-todos-overview.svg)

---

## 2. Data Model

### 2.1 TodoItem State Machine

`pending → in_progress → done`（状态只能前进，跳过时前端插入占位）

- Status can **only advance**: `pending → in_progress → done`
- `done` items are **fully immutable** (both status and content)
- The server auto-corrects violations; the frontend inserts visual placeholders for skipped items

### 2.2 Core Types

```typescript
interface TodoItem {
  id: string; // Stable identifier across calls
  content: string; // Task description
  status: "pending" | "in_progress" | "done"; // Forward-only status
}

interface WriteTodosInput {
  todos: TodoItem[]; // Full list submitted each call
}

interface WriteTodosOutput {
  message: string; // Coaching feedback for the model
  todos: TodoItem[]; // Authoritative merged list (may differ from input)
  corrections?: TodoCorrection[]; // Auto-correction records
}
```

### 2.3 Auto-Correction Types

```typescript
type TodoCorrection = {
  todoId: string;
  content: string;
  action:
    | "restore_done" // Restored an accidentally deleted done item
    | "drop_in_progress" // Removed in_progress item (replanning)
    | "block_status_rollback" // Blocked done→non-done status rollback
    | "block_content_change" // Blocked content modification on done item
    | "demote_extra_active" // Demoted extra in_progress to pending
    | "drop_duplicate_id" // Dropped duplicate id entry
    | "promote_next_pending"; // Promoted next pending to in_progress
  message?: string;
};
```

---

## 3. Server Execution Pipeline

Each `write_todos` call passes through a 5-step pipeline:

```
input.todos
  ↓
① deduplicateTodos  — Remove duplicates
  ↓
② mergeTodos        — Merge with previous state, enforce immutability
  ↓
③ autoPromote       — Auto-promote if no active item
  ↓
④ enforceStatusOrder — Enforce single in_progress
  ↓
⑤ buildStageReminder — Generate coaching message
  ↓
context.todos = merged   // Update agent context
  ↓
return { todos, message, corrections }
```

### 3.1 Deduplication

Deduplicates by id, keeping the first occurrence. Duplicates are recorded as `drop_duplicate_id` corrections.

### 3.2 Merge

Merges the submitted list with `context.todos` (previous call result):

| Scenario                  | Handling                                         | Correction              |
| ------------------------- | ------------------------------------------------ | ----------------------- |
| Done item omitted         | **Auto-restore** — done items cannot be deleted  | `restore_done`          |
| Done item status changed  | **Block** — preserve original status and content | `block_status_rollback` |
| Done item content changed | **Block** — done items are fully immutable       | `block_content_change`  |
| in_progress → pending     | **Block** — status can only advance              | `block_status_rollback` |
| in_progress item removed  | **Allow** — treated as replanning                | `drop_in_progress`      |
| pending item removed      | **Allow** — treated as plan simplification       | (none)                  |
| New id appears            | **Append to end**                                | (none)                  |

**Design intent**: Done items represent stages that produced output — downstream stages may depend on those outputs, so
immutability is required.

### 3.3 Auto-Promote

When all three conditions are met, auto-promotes the first pending item to in_progress:

1. No in_progress items exist
2. At least one pending item exists
3. At least one done item exists (excludes initial plan creation)

This avoids wasting a round-trip when the model forgets to advance the next stage.

### 3.4 Status Order Enforcement

Scans the list ensuring at most one `in_progress` item. If multiple are found, keeps the first and demotes the rest to
`pending` (`demote_extra_active`).

### 3.5 Stage Reminder Generation

Generates coaching messages (wrapped in `<system-reminder>`) to guide the model's next action:

| State             | Message template                                                                                                                                   |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| All done          | `"All stages complete. Deliver the final output to the user now."`                                                                                 |
| Active + has next | `"[Stage N/M] Execute "xxx" to completion first — only after output is verified, call write_todos once to mark "xxx" done and "yyy" in_progress."` |
| Active + no next  | `"[Stage N/M] Execute "xxx" to completion first (final stage) — only after output is verified, mark done then deliver to user."`                   |
| No active         | `"[Stage N/M] No active stage — mark the first pending item as in_progress to begin."`                                                             |

---

## 4. Agent Streaming Integration

### 4.1 Context Maintenance

After tool execution, the merged result is stored in `ZapvolContext.todos`. This persists throughout the agent execution
cycle for subsequent tool calls and streaming control.

### 4.2 Forced Tool Usage (toolChoice)

In the agent's `prepareStep` callback, the system checks for incomplete items:

```typescript
const hasIncompleteTodos = ctx.todos?.some((t) => t.status !== "done") ?? false;
return {
  messages: applyCacheControl(preparedMessages, model),
  ...(hasIncompleteTodos && { toolChoice: "required" }),
};
```

When incomplete items exist, `toolChoice: "required"` forces the model to continue calling tools — **preventing
premature text-only exit**. Only after all items are `done` can the model freely choose whether to use tools.

---

## 5. Frontend Rendering Pipeline

The frontend transforms flat parts arrays into grouped structures via the `useAgentMessage` hook.

### 5.1 Three-Level Performance Strategy

| Level | Condition                                              | Complexity             | Description                             |
| ----- | ------------------------------------------------------ | ---------------------- | --------------------------------------- |
| L0    | `parts` + `isStreaming` + `finishReason` all unchanged | O(1)                   | Return cache                            |
| L1    | `!everHadWriteTodos`                                   | O(n) scan              | No write_todos ever seen — pass through |
| L2    | Has write_todos                                        | O(n) merge + stabilize | Full merge + reference stabilization    |

`finishReason` comes from `message.metadata.finishReason` (assistant messages), written by the server when the stream
terminates (`stop` / `tool-calls` / `length` / `abort` / `error`). It participates in both the memo key and the status
decision tree as a terminal-state fallback signal.

### 5.2 Grouping Algorithm

![computeMergedParts Algorithm](/docs/images/use-agent-message-algorithm.svg)

**Key concepts**:

- **displayTodo**: The "currently active" item — prefers `in_progress`, falls back to last `done`, then first item
- **group**: Consecutive write_todos calls with the same displayTodo
- **subparts**: Non-write_todos content (text, reasoning, other tool calls) produced during a group
- **next group (lookahead)**: When displayTodo changes and the current group is flushed, the **new** write_todos call is
  passed as `next` to `buildMergedPart` — used to detect dropped items and pull the matching correction

![Grouping Merge Example](/docs/images/use-agent-message-merge-example.svg)

After merging, each group is wrapped as `WriteTodosInputWithSubparts`:

```typescript
type WriteTodosStatusOverride =
  | "done" // Completed normally (next.todos contains it as done, or finishReason fallback)
  | "in_progress" // Currently active, still streaming
  | "dropped" // Removed by re-planning (displayTodo missing from next.todos)
  | "aborted" // finishReason="abort" while still in_progress
  | "error"; // finishReason="error" while still in_progress

type WriteTodosInputWithSubparts = WriteTodosInput & {
  subparts: ZapvolMessagePart[]; // Non-todo content during this group
  hasNext?: boolean; // Whether more groups follow (controls connector line)
  statusOverride: WriteTodosStatusOverride;
  isStreaming?: boolean; // Controls heartbeat animation
  droppedCorrection?: TodoCorrection; // Extracted from next.output.corrections when statusOverride='dropped'
};
```

**Note**: Merging prefers `output.todos` (server-merged authoritative list), falling back to `input.todos` (raw model
output). This keeps frontend display aligned with server-side invariants.

### 5.3 Terminal State Decision Tree

`buildMergedPart` computes `statusOverride` by the following priority, aligning frontend display semantics with the
server's merge semantics:

| Priority | Condition                                                                     | statusOverride    | UI                                                 |
| -------- | ----------------------------------------------------------------------------- | ----------------- | -------------------------------------------------- |
| 1        | `next.todos` does not contain current displayTodo (server `drop_in_progress`) | `dropped`         | AlertTriangle icon + "replaced during re-planning" |
| 2        | Has next group **or** all items done                                          | `done`            | CheckCircle icon                                   |
| 3        | `finishReason === "abort"` (still stuck in_progress)                          | `aborted`         | Square icon + "aborted"                            |
| 4        | `finishReason === "error"` (still stuck in_progress)                          | `error`           | XCircle icon + "ended with error"                  |
| 5        | `finishReason` is any other terminal value (`stop`/`tool-calls`/`length`)     | `done` (fallback) | CheckCircle icon                                   |
| 6        | Still streaming (`finishReason === undefined`)                                | `in_progress`     | Heartbeat dot                                      |

**Dropped detection** relies solely on whether `next.output.todos` contains the prev group's `displayTodo.id` — it does
not depend on the `corrections` field format:

```typescript
const wasDropped = !!prevDisplayId && !!nextTodos && !nextTodos.some((t) => t.id === prevDisplayId);
```

Whether the server records a `drop_in_progress` correction does not affect detection — it only determines whether an
explanatory message can be lifted from `next.output.corrections` into the prev group's `droppedCorrection` field (used
for UI hint text).

### 5.4 Dropped + Empty Subparts Silent Skip

When a group satisfies both conditions, `flushGroup` **does not render** it:

1. `wasDropped === true` (removed by re-planning)
2. `subparts.length === 0` (replaced immediately after planning, no actual work produced)

This avoids zero-output empty shells from "model planned a stage then immediately re-planned it away" entering the UI
(typical scenario: only `step-start` between call N and call N+1). If the dropped group did produce subparts (e.g. the
model emitted some text before re-planning), the group is kept and labeled with AlertTriangle + "replaced during
re-planning" — the intermediate output is preserved.

### 5.5 Skip Detection

When the model marks items as done while skipping `in_progress`, the hook inserts placeholder groups to ensure every
completed item has visual representation.

![Skip Detection Example](/docs/images/use-agent-message-skip-detection.svg)

### 5.6 Reference Stabilization

During streaming, each new chunk produces a new parts array. `stabilizeRefs` compares items one by one, reusing old
references for unchanged content to enable efficient React shallow comparison.

Merged-part comparison fields: `statusOverride`, `isStreaming`, `todos`, `droppedCorrection`, `hasNext`, and per-element
`subparts` references.

![Reference Stabilization](/docs/images/use-agent-message-stabilization.svg)

---

## 6. Key Design Decisions

| Decision                                                               | Rationale                                                                                                          |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| Server maintains invariants, not model                                 | LLMs forget, hallucinate, and rollback state; server acts as guardrail                                             |
| Done items fully immutable (status + content)                          | Downstream stages may depend on completed outputs; mutation breaks causality                                       |
| Auto-restore missing done items                                        | Model may accidentally omit done items during replanning                                                           |
| Auto-promote first pending to in_progress                              | Model often forgets to advance; auto-promotion saves a round-trip                                                  |
| `toolChoice: "required"` blocks early exit                             | Prevents model from skipping remaining stages with text-only output                                                |
| Corrections carry message field                                        | Corrections aren't silent — model needs to understand what happened                                                |
| Frontend prefers `output.todos` over `input.todos`                     | Server-merged result is authoritative; may include auto-corrections                                                |
| `useRef` instead of `useMemo` for flag                                 | Need cross-render persistence for `everHadWriteTodos` flag                                                         |
| Dropped detection uses `next.todos` presence, not corrections          | Server's authoritative signal is the merged list itself; presence check decouples frontend from corrections format |
| `metadata.finishReason` as terminal-state fallback                     | Stream may terminate without the model marking the last item done; finishReason resolves the dangling in_progress  |
| Dropped + empty subparts silently skipped                              | "Planned then immediately replaced" empty shells have low information value; preserve only when subparts exist     |
| `droppedCorrection` lifted from next group into prev group by the hook | Resolves the ownership mismatch where the correction is in `next.output` but must be displayed on the prev group   |
