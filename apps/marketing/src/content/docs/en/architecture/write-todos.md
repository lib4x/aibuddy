---
title: write_todos Tool
description:
  Planning tool with server-side invariant enforcement — execution pipeline, agent streaming integration, and frontend
  rendering
lang: en
order: 9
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
⑤ buildMessage      — Generate coaching message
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
| Done item content changed | **Block** — done items are fully immutable       | `block_status_rollback` |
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

### 3.5 Message Generation

Generates coaching messages to guide the model's next action:

| State             | Message template                                                                                                              |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| All done          | `"All stages complete. Deliver the final output to the user now."`                                                            |
| Active + has next | `"[Stage N/M] Execute "xxx" to completion first — only after output is verified, call write_todos to mark done and advance."` |
| Active + no next  | `"[Stage N/M] Execute "xxx" to completion first (final stage) — mark done then deliver."`                                     |
| No active         | `"[Stage N/M] No active stage — mark the first pending item as in_progress to begin."`                                        |

---

## 4. Agent Streaming Integration

### 4.1 Context Maintenance

After tool execution, the merged result is stored in `ZapvolContext.todos`. This persists throughout the agent execution
cycle for subsequent tool calls and streaming control.

### 4.2 Forced Tool Usage (toolChoice)

In the agent's `prepareStep` callback, the system checks for incomplete items:

```typescript
const hasPendingTodos = ctx.todos?.some((t) => t.status !== "done") ?? false;
return {
  messages: applyCacheControl(preparedMessages, model),
  ...(hasPendingTodos && { toolChoice: "required" }),
};
```

When incomplete items exist, `toolChoice: "required"` forces the model to continue calling tools — **preventing
premature text-only exit**. Only after all items are `done` can the model freely choose whether to use tools.

---

## 5. Frontend Rendering Pipeline

The frontend transforms flat parts arrays into grouped structures via the `useAgentMessage` hook.

### 5.1 Three-Level Performance Strategy

| Level | Condition                    | Complexity             | Description                             |
| ----- | ---------------------------- | ---------------------- | --------------------------------------- |
| L0    | `parts === memo.sourceParts` | O(1)                   | Reference unchanged — return cache      |
| L1    | `!everHadWriteTodos`         | O(n) scan              | No write_todos ever seen — pass through |
| L2    | Has write_todos              | O(n) merge + stabilize | Full merge + reference stabilization    |

### 5.2 Grouping Algorithm

![computeMergedParts Algorithm](/docs/images/use-agent-message-algorithm.svg)

**Key concepts**:

- **displayTodo**: The "currently active" item — prefers `in_progress`, falls back to last `done`, then first item
- **group**: Consecutive write_todos calls with the same displayTodo
- **subparts**: Non-write_todos content (text, reasoning, other tool calls) produced during a group

![Grouping Merge Example](/docs/images/use-agent-message-merge-example.svg)

### 5.3 Skip Detection

When the model marks items as done while skipping `in_progress`, the hook inserts placeholder groups to ensure every
completed item has visual representation.

![Skip Detection Example](/docs/images/use-agent-message-skip-detection.svg)

### 5.4 Reference Stabilization

During streaming, each new chunk produces a new parts array. `stabilizeRefs` compares items one by one, reusing old
references for unchanged content to enable efficient React shallow comparison.

![Reference Stabilization](/docs/images/use-agent-message-stabilization.svg)

---

## 6. Key Design Decisions

| Decision                                           | Rationale                                                                    |
| -------------------------------------------------- | ---------------------------------------------------------------------------- |
| Server maintains invariants, not model             | LLMs forget, hallucinate, and rollback state; server acts as guardrail       |
| Done items fully immutable (status + content)      | Downstream stages may depend on completed outputs; mutation breaks causality |
| Auto-restore missing done items                    | Model may accidentally omit done items during replanning                     |
| Auto-promote first pending to in_progress          | Model often forgets to advance; auto-promotion saves a round-trip            |
| `toolChoice: "required"` blocks early exit         | Prevents model from skipping remaining stages with text-only output          |
| Corrections carry message field                    | Corrections aren't silent — model needs to understand what happened          |
| Frontend prefers `output.todos` over `input.todos` | Server-merged result is authoritative; may include auto-corrections          |
| `useRef` instead of `useMemo` for flag             | Need cross-render persistence for `everHadWriteTodos` flag                   |
