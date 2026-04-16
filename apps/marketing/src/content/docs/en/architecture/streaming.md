---
title: Streaming Architecture
description:
  Data part protocol, transport-agnostic StreamWriter, and Redis-backed resumable SSE with Promise chain ordering
  guarantees
lang: en
order: 10
---

## Overview

The agent produces a continuous stream of output during execution — text tokens, tool call results, state transitions,
notifications, and metadata. This stream must be delivered reliably to the client across potentially unstable network
connections, and must work identically on both web (SSE) and desktop (IPC) platforms.

The streaming architecture has three layers:

1. **StreamWriter** — Transport-agnostic event output interface
2. **Data Part Protocol** — Custom events multiplexed alongside AI SDK content
3. **Resumable SSE** — Redis-backed stream recovery for web clients

---

## StreamWriter Interface

The backend agent writes events through a transport-agnostic `StreamWriter` interface. The business layer injects the
concrete implementation:

```typescript
export interface StreamWriter {
  write(event: { type: `data-${string}`; data: unknown; transient?: boolean }): void;
}
```

| Platform      | Implementation                |
| ------------- | ----------------------------- |
| Web (SSE)     | Wraps `UIMessageStreamWriter` |
| WebSocket     | Wraps `wsRoom.broadcast()`    |
| Desktop (IPC) | Wraps Electron IPC send       |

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
