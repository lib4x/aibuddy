---
title: Streaming Architecture
description:
  Data part protocol, transport-agnostic StreamWriter, and Redis-backed resumable SSE with Promise chain ordering
  guarantees
lang: en
order: 11
---

## Overview

The agent produces a continuous stream of output during execution — text tokens, tool call results, state transitions,
notifications, and metadata. This stream must be delivered reliably to the client across potentially unstable network
connections, and must work identically on both web (SSE) and desktop (IPC) platforms.

The streaming architecture has four layers:

1. **StreamWriter** — Transport-agnostic event output interface
2. **Data Part Protocol** — Custom events multiplexed alongside AI SDK content
3. **Task Transport** — SSE (default) or WebSocket alternative, both carrying the same frame format
4. **Resumable SSE** — Redis-backed stream recovery, SSE path only

---

## StreamWriter Interface

The backend agent writes events through a transport-agnostic `StreamWriter` interface. The business layer injects the
concrete implementation:

```typescript
export interface StreamWriter {
  write(event: { type: `data-${string}`; data: unknown; transient?: boolean }): void;
}
```

| Platform            | Implementation                                                                     |
| ------------------- | ---------------------------------------------------------------------------------- |
| Web — SSE (default) | Wraps `UIMessageStreamWriter` from `createUIMessageStream({ execute })`            |
| Web — WebSocket     | Same `UIMessageStreamWriter`; frames are piped to `wsRoom.send(connectionId, ...)` |
| Chat broadcast      | Room-wide fan-out via `wsRoom.broadcast()` (text-only, chat service only)          |
| Desktop (IPC)       | Wraps Electron IPC send                                                            |

Events are classified as **persistent** (stored in message history via `context.write()`) or **transient** (displayed
but not persisted via `context.writeTransient()`). State transitions and notifications are typically transient; tool
results and text content are persistent.

---

## Data Part Protocol

The Vercel AI SDK defines a standard streaming protocol for text and tool-call chunks. Zapvol extends this with custom
**data part events** that carry agent-specific metadata alongside the content stream:

| Event          | Payload                                    | Purpose                                                      |
| -------------- | ------------------------------------------ | ------------------------------------------------------------ |
| `agent-init`   | Agent config, sandbox metadata, model info | Bootstrap client-side agent state before first token         |
| `agent-state`  | `AgentStateKey` enum value                 | Drive the UI progress indicator through state transitions    |
| `notification` | Message string + severity level            | Surface agent-generated notifications as toast messages      |
| `title-update` | Auto-generated title string                | Update the task title without a separate API call            |
| `tool-stream`  | stdout/stderr line chunks                  | Stream tool execution output in real-time (e.g., build logs) |

All events are multiplexed into the same SSE stream as content, ensuring a single connection carries all agent-to-client
communication.

### State Transition Events

The `toUIMessageStream()` function maps AI SDK stream parts to state events: `start` → generating, `start-step` →
executing, `finish` → completed, `error` → error, `abort` → aborted. Each transition is broadcast as a transient
`agent-state` event.

### Message Metadata

The `messageMetadata` callback attaches timing and usage data to stream messages:

| Field             | Set when                       | Purpose                       |
| ----------------- | ------------------------------ | ----------------------------- |
| `streamCreatedAt` | Stream start                   | Latency measurement baseline  |
| `firstTokenAt`    | First text/reasoning/tool-call | Time to first token metric    |
| `completedAt`     | Stream finish                  | Total execution duration      |
| `totalUsage`      | Stream finish                  | Token counts (input + output) |
| `finishReason`    | Stream finish                  | Why the agent stopped         |

---

## Task Transport — SSE (default) vs WebSocket (opt-in)

![SSE vs WebSocket transport](/docs/images/task-transport-sse-vs-ws.svg)

The orchestrator exposes **one stream core** (`buildUiStream`) and two transport wrappers on the same class:

| Wrapper     | Entry                          | Client reaches it via                                        | Wire format                                                                   |
| ----------- | ------------------------------ | ------------------------------------------------------------ | ----------------------------------------------------------------------------- |
| `execute`   | `POST /api/tasks/:id/messages` | `DefaultChatTransport` with standard `fetch`                 | SSE frames `data: <UIMessageChunk JSON>\n\n`                                  |
| `executeWs` | `task:stream:start` on `/ws`   | `DefaultChatTransport` with `createWsFetch()` synthetic body | WS text frames `{ type: "task:stream:frame", taskId, frame: UIMessageChunk }` |

**Key property — format equivalence**: `toUIMessageStream()` produces the same `UIMessageChunk` JSON objects in both
paths. SSE adds a `data:` prefix; WS wraps in an envelope. The agent engine, writer, and `useChat` consumer are
completely transport-agnostic.

### When to pick which

| Factor              | SSE                                                              | WebSocket                                                                                                        |
| ------------------- | ---------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| Default             | On unless `VITE_TASK_WS_TRANSPORT=1`                             | Opt-in                                                                                                           |
| Resume after drop   | Yes — Redis-backed `streamContext.saveStream` (see next section) | None — reconnect refetches DB history; in-flight frames lost                                                     |
| Connection model    | One HTTP request per task run                                    | One long-lived socket shared with chat + any future features                                                     |
| Desktop             | n/a — desktop uses IPC                                           | n/a — `customFetch` short-circuits WS                                                                            |
| Multi-process infra | Redis Streams for resume                                         | Redis Pub/Sub already in `wsRoom` for chat broadcast; point-to-point via `wsRoom.send(connectionId)` bypasses it |

SSE remains the recommended default because of resume. WebSocket is useful for eventual bidirectional features (cheaper
abort round-trip, live cursor hints, shared socket with chat/presence) and for environments where SSE is blocked.

### Abort flow (identical on both transports)

The client's Stop button always goes through `POST /api/tasks/:id/abort`. That handler calls `taskOrchestrator.abort`,
which runs two steps in order:

1. `taskService.abort(userId, taskId)` — ownership check + `isActive=false`. Throws on unauthorized access.
2. `abortManager.abort(taskId)` — fires the `AbortSignal` passed into `runAgentStream`, interrupting the LLM at its next
   await point.

The WS `task:stream:abort` message routes to the same orchestrator method, so the two transports have byte-identical
Stop semantics. (Client-side, useChat's internal signal aborts only detach the local consumer — they do **not** fire an
abort to the server, matching SSE's behavior when the HTTP connection drops.)

---

## Resumable SSE (Redis-backed)

Network interruptions during long agent runs (which can span minutes) would normally require re-execution. Zapvol solves
this with a **resumable stream protocol** backed by Redis:

![Resumable SSE](/docs/images/agent-resumable-sse.svg)

### Three-Phase Protocol

**Phase 1 — Normal streaming**: The writer appends each chunk to a Redis stream key and publishes it to the listener
channel. The client receives chunks in real-time.

**Phase 2 — Network interruption**: The writer continues appending chunks to Redis. The client is disconnected but no
data is lost — Redis buffers everything.

**Phase 3 — Client reconnects**: The client sends a resume request with the stream ID. The server replays the full
history from Redis, then transitions to live streaming. From the client's perspective, the stream was never interrupted.

### Ordering Guarantee

The most critical aspect of this design is strict ordering. Each listener maintains its own **Promise chain** — every
write (history replay and live chunks alike) is serialized through this chain:

```typescript
for (const listener of state.listeners) {
  listener.chain = listener.chain.then(() => publisher.publish(listener.channel, value));
}
```

This ensures **strict FIFO delivery** without sequence numbers or deduplication logic. History replay and live chunks
flow through the same chain, so a reconnecting client sees an uninterrupted stream.

### Stream Lifecycle

| Operation      | Redis command                 | Purpose                        |
| -------------- | ----------------------------- | ------------------------------ |
| Append chunk   | `APPEND` to stream key        | Buffer data for replay         |
| Live delivery  | `PUBLISH` to listener channel | Push to connected clients      |
| Resume request | `GET` full history            | Replay all buffered chunks     |
| Completion     | `SET status = "done"`         | Signal end of stream           |
| Cleanup        | Key expiration (TTL)          | Automatic resource reclamation |
