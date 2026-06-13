---
title: Task Orchestration
description:
  The server's task execute() lifecycle — how five phases coordinate and what role each node plays from birth to release
lang: en
order: 3
---

## Overview

The Task Orchestrator is the concrete host that runs the [Agent Engine](/docs/en/agent/agent-engine) over HTTP. The
agent engine is platform-agnostic and lives in `@zapvol/backend`; the orchestrator is the server-only shell around it
that adds everything HTTP plus multi-tenancy requires.

This page is organised around two questions:

1. **What does each phase do, and how do adjacent phases hand off to each other?**
2. **For every node/entity on the diagram, when is it born, what is it used for, and when is it released?**

Orchestrator source: `apps/server/src/services/task-loop-input.ts`. Desktop has a parallel shell at
`apps/desktop/src/main/handlers/agent-handler.ts` — same phases minus the lock / Redis / credit concerns.

---

## Architectural boundary

![Architecture Boundary](/docs/images/task-orchestration-boundary.svg)

The orchestrator never touches LLM mechanics. It assembles the `ZapvolContext`, injects dependencies, hands control to
`runAgentLoop`, and persists the result. Everything inside the agent stream is documented separately in
[Agent Engine](/docs/en/agent/agent-engine) and its subsystem pages.

---

## The 5-phase lifecycle

![Task Execute Lifecycle](/docs/images/task-execute-lifecycle.svg)

A single `execute(taskId, user, body)` call moves through five phases. Each phase has a narrow **goal**, consumes
specific **inputs** from the phase before it, and produces **outputs** that the next phase depends on. Viewing the
pipeline as a series of hand-offs is more useful than viewing it as a list of operations. Every phase lives entirely
server-side in a single request scope except for the four background jobs (fire-and-forget from phase ④) and the SSE
resume buffer (Redis-hosted, phase ⑤ writes, later requests read).

### Core data structures

Key objects that flow between phases. Understanding what they contain and why they exist makes the phase breakdown
easier to follow.

#### `CompactionCheckpoint` — cross-round token + in-progress snapshot

Two fields that survive across rounds (round-level compaction state itself moved into a `compact_boundary` meta message
inline in the message stream — see [compaction](/docs/en/agent/compaction)):

- `lastStepTotalTokens?` — LLM-measured `step.usage.totalTokens` from the last step (`undefined` on first round). Anchor
  for next round's inputTokens estimation.
- `inProgressRound?` — `{ toolCompactions, activatedExtraRounds }` — present only during HITL pause to preserve
  in-progress tool-map and Cr activation count across loop boundaries. Cleared on natural round completion.

**Lifecycle**: at stream `onFinish`, `afterTurnCheckpoint()` produces a snapshot containing `inProgressRound` (always)
and `newBoundary` (when the round added new compactions vs the previous boundary). `finalizeRound` then writes
`lastStepTotalTokens` + `inProgressRound` into `task.metadata` and appends a new `compact_boundary` meta message into
`task_message` when `newBoundary` is non-null. The next round's `loadTaskData` reconstructs the checkpoint from
`task.metadata`; `buildLoopInput` derives prefix shape by scanning the message stream backward for the most recent
compact boundary. First-round tasks use `EMPTY_COMPACTION_CHECKPOINT` (both fields undefined).

#### `ExecutionSession` — cross-callback mutable state

The sole communication channel between `createUIMessageStream`'s `execute` / `onFinish` / `onError` callbacks:

- `abortController` / `streamStartedAt` — lifecycle management
- `resolvedModelId` / `compactionDeps` / `context` — produced by execute, consumed by onFinish (`compactionDeps` for
  background jobs only)
- `stepUsages` — per-step token usage, accumulated during execute, persisted in onFinish
- `afterTurnCheckpoint` — method reference (not the full `runResult`), called once then cleared in onFinish
- `error` — written by onError, read by onFinish

**Why it exists**: Vercel AI SDK's `createUIMessageStream` is callback-driven with no return-value passing between
callbacks, so a shared mutable object is required. Intentionally narrow — only cross-callback data lives here; `sandbox`
and other execute-only locals stay off the session.

> `createUIMessageStream`'s `execute`, `writer.write` / `writer.merge`, custom data-\* events, and the transient flag —
> every key concept used here is unpacked in
> [AI SDK → createUIMessageStream and writer](/docs/en/ai-sdk/ui-message-stream). The L3 callback firing times
> (`onFinish` / `onError`) are in [Runtime Lifecycle](/docs/en/ai-sdk/lifecycle#same-named-callbacks--the-biggest-trap).

**Built in**: phase ② (empty), populated in phase ③, consumed in phase ④.

#### `ZapvolContext` — agent runtime environment

Per-call execution context created by `zapvolContextSchema.parse()`:

- **Identity**: `taskId`, `userId`, `sandbox` (filesystem + shell)
- **Output**: `writer` (SSE / IPC event writer)
- **Runtime state**: `reminders` (per-step system reminders), `todos` (prevents premature exit)
- **Extensions**: `memorySandbox` (cross-session memory), `subagentDefs` (subagent definitions), `team` (team identity)
- **Helper methods**: `write()` / `writeTransient()` / `addReminder()` / `getRemindersText()`

**Why it exists**: the agent engine is platform-agnostic (`@zapvol/backend`) — it doesn't know whether it's running on
server or desktop. Context encapsulates platform differences (sandbox type, writer protocol) behind a uniform interface.

**Built in**: phase ③ step 1, lives through the entire agent execution until phase ④.

#### `CompactionDeps` — compression infrastructure

Shared dependency bundle for C0-C6 compaction stages:

- `taskId` + `storage` (sandbox read/write cache)
- `createModel` (builds the compression LLM)
- `contextWindow` + `compactionModelId`

**Built in**: phase ③ step 5 `createCompactionDeps()`. The agent engine constructs its own `CompactionDeps` internally
from flat params (`contextWindow`, `compactionModelId`, `context.sandbox`); the orchestrator's copy is used only by
background jobs in phase ④.

### Phase-by-phase breakdown

#### ① Gate keeping

Four cheap sequential checks that can reject the request before any streaming begins. The lock is wrapped in a
`try/catch` so any failure path still releases it. This is the only phase that can fail before the SSE response starts.

1. **Acquire lock** — Redis `SET NX` on `task:{taskId}:lock`. Failure → HTTP 409, no I/O.
2. **Verify ownership** — `getTaskForExecution(userId, taskId)`. Also returns `messageCount` + `metadata` for step ③ and
   phase ②.
3. **Persist inbound message** — resume-safe: the user message is in DB even if the stream dies later.
4. **Check credit quota** — rejects with HTTP 402 if the user's balance is exhausted.

Hand-off to phase ②:

- **lock held** — Redis distributed lock preventing concurrent execution of the same task
- **user message persisted** — inbound message in DB, resume-safe even if the stream dies later
- **credit quota confirmed** — user has sufficient balance to proceed
- **task metadata loaded** — `messageCount` + persisted compaction state from prior rounds

#### ② Load & prepare

Produces everything the agent stream will need.

1. **Load task data** — `loadTaskData(taskId, metadata)` receives the metadata already fetched in phase ①② to avoid a
   redundant DB query. Returns conversation history, compaction artifact map, a fresh assistant message ID, an
   `oldAssistantMessage` handle (on resume), and a fully constructed `CompactionCheckpoint`.
2. **Build `CompactionCheckpoint`** — encapsulated inside `loadTaskData`. Four fields that must move together (context
   tokens + round/tool/stage compaction indices). First-round tasks use the frozen `EMPTY_COMPACTION_CHECKPOINT`
   constant.
3. **Create root sandbox** — `createSandbox({ id: taskId })`, kept as a local (not on session).
4. **Initialise `ExecutionSession`** — minimal fields: `abortController`, `streamStartedAt`, empty `stepUsages`. No
   sandbox, no runResult, no captured state yet.

Hand-off to phase ③:

- **`uiMessages`** — full conversation history from DB, the context the agent reasons over
- **`compactionMap`** — `Map<assistantMsgId, MessageCompaction>`: per-round compression artifacts (round summaries,
  token counts, offload paths) that enable round degradation
- **`checkpoint`** — previous round's end-state snapshot (context tokens + the compaction state snapshot); lets
  `buildLoopInput` eagerly restore the exact compression state before the new round begins
- **root `sandbox`** — filesystem + shell execution environment for agent tools; kept as a local, not on session
- **empty `ExecutionSession`** — cross-callback mutable state carrier; populated by phase ③, read by phase ④

#### ③ Stream setup

The meaty phase, running inside the `createUIMessageStream({ execute })` callback. It assembles the agent's runtime
environment and hands control to the agent engine.

1. **Parse `ZapvolContext`** — `zapvolContextSchema.parse({ taskId, userId, sandbox, writer })`.
2. **Schedule title** — fire-and-forget via module-level `emitTitleWhenReady` (never pins context).
3. **Resolve agent setup** — parallel: user tier + provider keys + agent config + subagent defs + sandbox readiness.
4. **Wire team feature** — `setupTeamForLead` if the tier enables team tools.
5. **Build compaction deps** — `createCompactionDeps` for background job use (the engine builds its own internally).
6. **Stand up memory sandbox** — persistent cross-session `NodeSandbox` + load memory index.
7. **Connect MCP** — `connectMcpTools(userId, taskId)`.
8. **Run agent stream** — `runAgentLoop(params)` with flat compaction config (`contextWindow`, `compactionModelId`).
   Store only `afterTurnCheckpoint` on session (not the full `runResult`).
9. **Merge into writer** — `writer.merge(toUIMessageStream(...))`. SSE bytes start flowing to the client.

Hand-off to phase ④ (after the SSE stream fully drains, `onFinish` fires):

- **`ZapvolContext` populated** — per-call runtime environment bundling writer, sandbox, memory, subagent definitions,
  team identity, todos, and reminders
- **`session.afterTurnCheckpoint` set** — a method reference (not the full `runResult`) that snapshots the three-layer
  compaction indices
- **`session.stepUsages` accumulated** — per-step token usage data

#### ④ Finalization

Runs inside `onFinish` after the SSE stream fully drains.

1. **Snapshot end-state** — call the stored accessor exactly once, collapsing live compactor state into a plain
   `CompactionCheckpoint` object. Clear the accessor immediately (makes the streaming object graph GC-eligible).
2. **Destructure session** — copy fields into locals so each background-job closure captures only what it uses.
3. **Persist round** — `finalizeRound` writes the assistant message + round metadata + the compaction state snapshot.
4. **Enqueue background jobs** — compaction summary, credit consumption, resource indexing, memory extraction.
5. **Save execution records** — written inline (not background) because the admin UI needs them immediately.

Hand-off to phase ⑤:

- **`CompactionCheckpoint` snapshot persisted** — the compaction state snapshot + `lastStepTotalTokens` written
  atomically to `TaskMetadata`; next round's `buildLoopInput` uses them to restore state
- **4 background jobs enqueued** — fire-and-forget via JobQueue

#### ⑤ Cleanup & resume

A `finally` block releases process-wide resources — all regardless of success or failure.

1. **Release abort slot** — `abortManager.remove(taskId)`.
2. **Disconnect MCP** — `mcpClientManager.disconnect(taskId)`.
3. **Release lock** — `releaseTaskLock(taskId)`.
4. **Buffer SSE for resume** (SSE path only) — `consumeSseStream` tees outgoing bytes into Redis Streams. Clients that
   drop mid-stream can call `resumeStream(taskId)` to replay and continue. See
   [Streaming Architecture → Resumable SSE](/docs/en/agent/streaming). The WebSocket path skips this; dropped WS clients
   refetch DB history on reconnect.

### Transport split — `buildUiStream` + two wrappers

The phase-③ `createUIMessageStream` call produces a transport-neutral `ReadableStream<UIMessageChunk>`. Two thin
wrappers around `buildUiStream` choose how to deliver frames:

- **`execute(taskId, user, body)`** — default SSE path. Wraps the stream in `createUIMessageStreamResponse` and tees
  into Redis via `consumeSseStream`. Returned as HTTP `Response` from `POST /api/tasks/:id/messages`.
- **`executeWs(taskId, userId, body, send)`** — opt-in WS path. `getReader()` on the same stream; each chunk is sent as
  `{ type: "task:stream:frame", taskId, frame }` via `wsRoom.send(connectionId, ...)`. No Redis buffering.

All phases ①–⑤ run identically under both wrappers — lock, session, agent run, finalize, cleanup are transport-blind.
Only the outermost framing differs. See
[Streaming Architecture → Task Transport](/docs/en/agent/streaming#task-transport--sse-default-vs-websocket-opt-in).

### Abort — real Stop, not just a DB flag

`taskOrchestrator.abort(userId, taskId)` is called by both `POST /api/tasks/:id/abort` (HTTP) and `task:stream:abort`
(WS). It runs two steps in order:

1. **`taskService.abort`** — ownership check + `isActive=false`. Throws on unauthorized access, so an attacker cannot
   enumerate taskIds to cancel other users' runs.
2. **`abortManager.abort(taskId)`** — fires the `AbortSignal` threaded into `runAgentLoop`. The agent interrupts at its
   next await point (mid-LLM call, mid-tool execution).

Ownership check runs first on purpose: an unauthorized caller never reaches step 2.

### Node lifecycle

Each node listed by phase: when it appears, who consumes it, when it is released.

#### Redis task lock

- **① Born** — `SET NX` acquired before anything else
- **①-⑤ Used** — every operation runs under the lock
- **⑤ Released** — `finally` block, unconditional
- **Role** — prevents concurrent execution of the same task. Failure short-circuits with HTTP 409

#### Message data (`uiMessages` + `compactionMap`)

- **② Born** — `loadTaskData` loads from DB
- **③ Used** — as `runAgentLoop` input
- **④ Used** — derives `oldAssistantMessage` merging on resume
- **④ Released** — unreferenced once finalize returns
- **Role** — conversation history the agent reasons over + restorable compaction artifacts

#### `CompactionCheckpoint`

- **② Loaded** — `loadTaskData` reconstructs from DB; first-round uses `EMPTY_COMPACTION_CHECKPOINT`
- **③ Input** — passed as `checkpoint` to `runAgentLoop`, consumed exactly once
- **④ Captured** — `afterTurnCheckpoint()` snapshots 3 indices, orchestrator adds `lastStepTotalTokens`
- **④ Persisted** — `finalizeRound` writes atomically to `TaskMetadata`, becomes next round's input
- **Role** — compression save point, passed across rounds to ensure each starts from the correct state

#### `ExecutionSession`

- **② Born** — empty fields (`abortController`, `streamStartedAt`, empty `stepUsages`)
- **③ Populated** — writes `resolvedModelId`, `compactionDeps` (for background jobs), `context`, `stepUsages`,
  `afterTurnCheckpoint`
- **③ Written** — `onError` writes `error`
- **④ Read** — `finalizeExecution` consumes all fields
- **⑤ Released** — unreachable once `onFinish` returns
- **Role** — single mutable state carrier shared across `execute` / `onFinish` / `onError` callbacks

#### `sandbox` (task)

- **② Born** — local `const sandbox = createSandbox({ id: taskId })`, **not** a session field
- **③ Used** — passed into `ZapvolContext`, `buildAgentSetup`, `createCompactionDeps`; engine derives its own storage
  from `context.sandbox`
- **③ Released** — orchestrator drops reference; still reachable via `context.sandbox` for agent stream and background
  jobs
- **Role** — filesystem + shell execution environment. Kept off session because `onFinish` never reads it

#### `ZapvolContext`

- **③ Born** — `zapvolContextSchema.parse({ taskId, userId, sandbox, writer })`
- **③ Used** — throughout the execute body
- **④ Used** — reads `context.memorySandbox` and `context.subagentExecutions`
- **⑤ Released** — with session
- **Role** — per-call runtime environment (writer, sandbox, memory, subagent defs, team, todos, reminders)

#### `memorySandbox` + `compactionDeps`

- **③ Born** — created during setup
- **③ Used** — `memorySandbox` consumed by `runAgentLoop` (via context); `compactionDeps` stored on session for
  background jobs (the engine builds its own internally from flat params)
- **④ Used** — consumed by `memory.extract` and `compaction.summary` background jobs
- **Released after last background job resolves**
- **Role** — cross-session memory storage + compaction dependency bundle (`createModel`, `contextWindow`,
  `compactionModelId`)

#### `runResult` / agent stream / step compactor

- **③ Born** — returned from `runAgentLoop`
- **③ Used** — stream merged into writer, drains gradually
- **④ Snapshot** — `afterTurnCheckpoint()` snapshots compactor end-state
- **④ Released** — the moment `session.afterTurnCheckpoint = undefined` runs
- **Role** — heaviest streaming object graph (stream buffers, compactor state, round fallbacks). Snapshot-and-release
  pattern is the key to bounded GC

#### `afterTurnCheckpoint` accessor

- **③ Born** — `session.afterTurnCheckpoint = runResult.afterTurnCheckpoint`
- **④ Used** — called exactly once
- **④ Released** — cleared to `undefined` immediately after calling
- **Role** — a method reference, not the full `runResult`. Dropping it releases the entire streaming object graph. Built
  via module-level `createAfterTurnCheckpoint`, whose closure cannot reach `runAgentLoop`'s locals

#### Background jobs (×4)

- **④ Born** — enqueued fire-and-forget
- **Async execution** — BullMQ on worker side; inline fallback in-process
- **Released when each Promise resolves**
- **Role** — non-blocking post-processing: round summary, credit deduction, resource indexing, memory extraction

#### `scheduleTitle` Promise

- **③ Born** — fire-and-forget
- **Used on resolve** — `.then` writes directly to SSE writer
- **Released on resolve** — may outlive phase ⑤
- **Role** — parallel title generation. `.then` callback built via module-level `emitTitleWhenReady`, captures only
  `taskId` and `writer`

#### SSE resume buffer

- **⑤ Born** — `consumeSseStream` hook
- **Used later** — by reconnecting client's `resumeStream(taskId)` call
- **Released on Redis TTL expiry**
- **Role** — tee of outgoing SSE bytes into Redis Streams for mid-stream reconnect replay. Server-only

---

## Closure isolation and memory reclamation

Three patterns keep the per-request object graph small enough to GC promptly. Core principle: **physically isolate the
capture scope of long-lived closures**.

| Pattern                                              | Where it applies                                  | Effect                                                                      |
| ---------------------------------------------------- | ------------------------------------------------- | --------------------------------------------------------------------------- |
| Keep `ExecutionSession` fields minimal               | Session shape                                     | Anything not read in `onFinish` stays a local in `execute` (`sandbox`)      |
| Snapshot live state once, drop the accessor          | `afterTurnCheckpoint` in phase ④                  | Releases the entire `runResult` + stream + compactor chain at phase ④ start |
| Build long-lived closures via module-level factories | `emitTitleWhenReady`, `createAfterTurnCheckpoint` | Closure scope can't reach the enclosing function's locals                   |

Under inline-mode job queues (desktop, dev fallback), the combination means: once the stream ends and background-job
closures are enqueued referencing only the specific fields they need, `ExecutionSession` becomes unreachable the moment
`onFinish` returns. The full `runResult` + step compactor + agent stream + message history chain all drop together.
Under BullMQ (production), background-job closures are discarded immediately because the payload is serialised to Redis
and the worker rebuilds its deps — the patterns are kept anyway because they're cheap, self-documenting, and
regression-proof if the deploy mode ever changes.

---

## Desktop parallel

`agent-handler.ts` on desktop mirrors this file's shape but drops HTTP-centric concerns:

| Concern            | Server                          | Desktop                       |
| ------------------ | ------------------------------- | ----------------------------- |
| Distributed lock   | Redis `SET NX`                  | not needed (single process)   |
| Credit quota check | checked before setup            | not needed                    |
| Resumable SSE      | Redis Streams buffer            | not needed (IPC stays alive)  |
| Team registration  | lazy on first team-enabled task | not registered (no team tier) |
| Job queue          | BullMQ on Redis                 | inline fire-and-forget        |
| Session state      | named interface                 | several `let` refs            |

The phase structure and the three closure isolation patterns are identical — the GC discipline is just as critical on
desktop, where inline jobs make the cost of retention most visible.

---

## Related docs

- [Agent Engine](/docs/en/agent/agent-engine) — ReAct loop, subsystems, architectural mapping
- [Context Compaction](/docs/en/agent/compaction) — how `checkpoint` is used + how `endState` indices are persisted and
  restored
- [Streaming Architecture](/docs/en/agent/streaming) — resumable SSE protocol
- [Background Job Queue](/docs/en/agent/background-jobs) — BullMQ vs inline, closure semantics
- [Agent Team](/docs/en/agent/agent-team) — the registry-based service lookup pattern
- [Memory System](/docs/en/agent/memory-system) — memory sandbox lifecycle + the `memory.extract` job
