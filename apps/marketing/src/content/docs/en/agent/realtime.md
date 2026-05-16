---
title: Realtime / WebSocket Subsystem
description:
  Single /ws endpoint with three scoping modes (per-connection, per-room, per-user), Redis pub/sub for multi-instance
  delivery, four-layer reliability (server ping, client watchdog, sweeper, reconnect with jitter), and the task
  reconciler that cleans zombie state when processes die mid-stream.
lang: en
order: 11.5
---

## What this doc answers

After reading this you understand the entire `/ws` subsystem: how messages are routed (broadcast to a room? push to one
user? send to one connection?), how connections survive network turbulence, what happens during a rolling deploy, and
how zombie task state gets cleaned up automatically.

This is the runtime infrastructure that powers chat conversations, task streaming, and task lifecycle notifications. The
streaming **protocol** (data parts, AI SDK chunks) is a separate concern covered in
[Streaming Architecture](./streaming).

## Key parameters

| Item                        | Value                        | Why                                                                |
| --------------------------- | ---------------------------- | ------------------------------------------------------------------ |
| Endpoint                    | `/ws`                        | Single endpoint for all real-time traffic                          |
| Auth                        | Cookie session (better-auth) | No per-connection token, browser sends cookie on upgrade           |
| Server ping interval        | 25 s                         | Aligned with Socket.IO / SignalR defaults                          |
| Client watchdog timeout     | 35 s                         | > ping interval + one round-trip; triggers proactive reconnect     |
| Connection sweeper interval | 30 s                         | Server-side stale-connection scan                                  |
| Stale-connection threshold  | 90 s                         | Three missed heartbeats; double sweeper interval                   |
| Task lock TTL               | 90 s                         | Same threshold as connection sweeper, lock-as-truth uniformity     |
| Lock heartbeat interval     | 30 s                         | One-third of TTL; survives one missed Redis call                   |
| Reconciler initial delay    | 60 s                         | Lets co-starting instances finish boot before sweeping             |
| Reconciler interval         | 2 min                        | Worst-case zombie-to-cleaned latency: ~3.5 min after process death |
| Client reconnect base delay | 1 s                          | Exponential backoff capped at 32 s, full jitter                    |
| Max reconnect attempts      | 10                           | Total wait ~17 min before giving up                                |

## Single endpoint, three scoping modes

All real-time traffic flows through one WebSocket per browser tab. Inside the server, the `wsHub` singleton tracks each
connection and routes messages by one of three scoping modes:

```mermaid
sequenceDiagram
  participant C1 as Client tab A · userX
  participant C2 as Client tab B · userX
  participant C3 as Client tab C · userY
  participant Hub as wsHub
  participant Redis

  Note over C1,Redis: ① Three scoping modes share one connection

  C1->>Hub: send_message
  Hub->>Hub: send(connectionId, error)
  Note right of Hub: per-connection — point-to-point reply

  Hub->>Redis: publish room channel
  Redis-->>Hub: deliver
  Hub-->>C1: chat:stream:frame
  Hub-->>C3: chat:stream:frame
  Note right of Hub: per-room — explicit join, multi-subscriber

  Hub->>Redis: publish user channel
  Redis-->>Hub: deliver
  Hub-->>C1: task:event
  Hub-->>C2: task:event
  Note right of Hub: per-user — automatic, all tabs of one user
```

| Mode                     | API                                             | Used by                                                                      |
| ------------------------ | ----------------------------------------------- | ---------------------------------------------------------------------------- |
| Per-connection           | `wsHub.send(connectionId, msg)`                 | HITL replies, error responses, task stream frames addressed to the caller    |
| Per-room (explicit join) | `wsHub.broadcast(roomId, msg)` + `join`/`leave` | Chat conversations: multiple participants subscribe to a conversationId      |
| Per-user (implicit)      | `wsHub.sendToUser(userId, msg)`                 | Task lifecycle events: any tab the user has open receives them, no subscribe |

The per-user mode is the foundation of the notification system. When a task completes on instance A and the user has two
tabs open against instance B, both tabs see the event because the userId index is maintained on every instance and
backed by Redis pub/sub.

## Connection lifecycle

```mermaid
sequenceDiagram
  participant C as Client
  participant W as /ws route
  participant Auth as better-auth
  participant Hub as wsHub
  participant T as Heartbeat-Sweeper

  Note over C,T: ① Establish
  C->>W: WebSocket upgrade · cookie
  W->>Auth: getSession(cookie)
  Auth-->>W: AuthUser or null
  Note right of W: unauthorized → close 4001 (terminal)<br/>authorized → register
  W->>Hub: register(connectionId, ws, userId)
  Hub->>Hub: maintain userToConnections index
  Hub-->>C: open · status connected

  rect rgba(52, 211, 153, 0.18)
    Note over C,T: ② Steady-state heartbeat (every 25 s)
    T->>C: ping (JSON, app-level)
    C->>W: pong
    W->>Hub: touch(connectionId) · refresh lastActivityAt
  end

  Note over C,T: ③ Detection — three independent paths
  Hub->>C: graceful close (1000 / 1006 / 1011 / 1008 / 4002)
  C->>C: watchdog · lastMessageAt exceeds 35 s · proactive close
  T->>Hub: sweeper · lastActivityAt exceeds 90 s
  Hub->>C: close 4002 (stale)

  Note over C,T: ④ Reconnect strategy
  C->>C: inspect close code
  Note right of C: terminal (1000 / 1008 / 4001) → stop reconnecting<br/>transient (1006 / 1011 / 4002 / others) → backoff with jitter
  C->>W: reconnect attempt (1, 2, 4, 8, 16, 32 s caps · full jitter)
  Note over C: visibilitychange / online events bypass backoff
```

### Close codes

| Code | Meaning                   | Client behavior                                         |
| ---- | ------------------------- | ------------------------------------------------------- |
| 1000 | Normal closure            | Stop reconnecting (user-initiated disconnect)           |
| 1006 | Abnormal closure          | Reconnect with backoff (most common)                    |
| 1008 | Policy violation          | Stop reconnecting (protocol error)                      |
| 1011 | Internal server error     | Reconnect with backoff                                  |
| 4001 | Unauthorized (custom)     | Stop reconnecting · upstream auth flow handles redirect |
| 4002 | Stale connection (custom) | Reconnect with backoff (sweeper closed us)              |

### Why server-driven heartbeat

Application-level `{type: "ping"}` from server every 25 s. Client responds with `{type: "pong"}`. Both sides track
`lastActivityAt`. This pattern matches Socket.IO and SignalR defaults. Server-driven beats client-driven because:

1. Tunable from one place without redeploying clients
2. A server ping arriving proves the server itself is alive — client-driven only proves the client is alive
3. Centralized rate-limit and abuse control

A complementary RFC 6455 native ping at the transport layer can be added if the WS adapter exposes it; it covers cases
where intermediaries strip application frames but preserve protocol control frames. Currently the JSON-level ping is the
sole heartbeat.

### Browser event triggers

Two `window` events bypass exponential backoff and trigger an immediate reconnect probe:

- `visibilitychange` (visible) — laptop wake / tab return
- `online` — network recovery / VPN reconnect

These detect "network came back" faster than the watchdog timeout, especially after a long sleep where the OS hasn't yet
noticed the disconnect.

## Multi-instance via Redis pub/sub

Each server process owns the connections that happen to land on it. To deliver a `task:event` to all of a user's tabs
when those tabs are spread across instances, every send goes through Redis pub/sub:

![Redis pub/sub cross-instance delivery](/docs/images/realtime-pubsub.svg)

Subscriptions are lazy: each instance subscribes to `zapvol:ws:user:{userId}` only while it has at least one connection
for that user. Last connection drops, instance unsubscribes. This keeps the subscription set proportional to active
users on that instance, not the total user base.

When Redis is unavailable (local dev), `sendToUser` falls back to local-only delivery within the single process.
Single-process dev works; multi-instance prod requires Redis.

The same pattern is reused for room channels (`zapvol:ws:room:{roomId}`), chosen by `wsHub.broadcast`.

## Reliability layers

Four mechanisms collaborate to keep the system honest:

![Reliability: 4 layers of defense](/docs/images/realtime-reliability.svg)

Each layer is cheap and independent — they don't replace each other, they cover different failure modes. The full
mapping from failure mode to which layer catches it:

| Failure mode              | First detection      | Backstop       |
| ------------------------- | -------------------- | -------------- |
| TCP half-dead (server)    | server sweeper 90 s  | —              |
| TCP half-dead (client)    | client watchdog 35 s | onclose        |
| Network swap / NAT rebind | online event         | watchdog 35 s  |
| Laptop wake               | visibilitychange     | watchdog 35 s  |
| Server restart            | onclose 1006         | backoff        |
| Auth expired              | close 4001           | stop reconnect |
| Heartbeat path stripped   | sweeper 90 s         | —              |

A real production WS implementation needs every row.

## Task reconciler — cleaning zombie state

Independent of WS, but related to the same multi-instance problem: when a server process dies mid-stream, the task it
was executing has `isActive = true` in the database, but no compute is running. Without intervention, the sidebar shows
that task spinning forever.

```mermaid
sequenceDiagram
  participant A as Instance A
  participant B as Instance B
  participant Redis
  participant DB as Postgres

  A->>DB: task X · isActive=true
  A->>Redis: SET task-lock:X · TTL 90 s

  loop every 30 s while task X runs
    A->>Redis: SET XX task-lock:X · TTL 90 s
  end

  Note over A: process killed (SIGKILL · OOM · rolling deploy)
  Note over Redis: heartbeat stops · TTL expires within 90 s

  loop every 2 min on every instance
    B->>DB: listActive()
    DB-->>B: rows including X
    B->>Redis: EXISTS task-lock:X
    Redis-->>B: 0 (lock gone)
    B->>DB: update X · isActive=false
    B->>Redis: publish zapvol:ws:user:userX (errored event)
  end
```

The reconciler runs on every instance. Operations are idempotent so concurrent runs are safe — no distributed lock
needed for the reconciler itself. Maximum zombie-to-cleaned latency is
`lock TTL (90 s) + sweep interval (2 min) = ~3.5 min` after process death.

When Redis is unavailable, `isTaskLocked` returns false. The reconciler falls back to a timestamp check:
`updatedAt < now - 5 min` indicates a zombie. Single-instance dev mode works correctly; this fallback is only ever
exercised when Redis is gone.

The reconciler is also the recovery path for the server-restart user experience: zombies become `kind: "errored"`
events, which surface as a red toast (and optional desktop notification) telling the user the task didn't survive a
deploy.

## Protocol shape

Every message has a top-level `type` discriminator using `{domain}:{subkind}` namespace. Some examples:

```
chat:stream:frame    chat:stream:end    chat:stream:error
task:stream:frame    task:stream:end    task:stream:error
task:event           agent:state        message:new          message:updated
typing               presence           ping                 error
```

`task:event` is the canonical task lifecycle notification:

```typescript
interface WsTaskEvent {
  type: "task:event";
  taskId: string;
  kind: "created" | "completed" | "hitl" | "aborted" | "errored";
  finishReason?: string;
  errorMessage?: string;
}
```

Client receives → invalidates the task list → toast / sidebar badge / desktop notification fire based on `kind`. No
client-side prev/current diff needed; the event itself is authoritative.

### Future-proofing

When new domains need notifications (schedule fires, credit warnings, etc.), add new typed interfaces under the same
naming convention:

```typescript
interface WsScheduleEvent {
  type: "schedule:event";
  scheduleId: string;
  kind: "fired" | "failed" | "missed";
  runId?: string;
}

interface WsCreditEvent {
  type: "credit:event";
  kind: "warning" | "exhausted";
  remaining: number;
}
```

Each domain stays typed. The `WsServerMessage` union grows linearly. Client-side discriminator switches stay exhaustive
under TypeScript's narrowing.

This is intentionally **not** a generic `{type: "notification", domain, event, payload}` envelope — type erasure trades
short-term simplicity for long-term cost. Multi-domain code without compile-time discriminators ages badly.

## What this subsystem does NOT do

- **No guaranteed delivery / replay** — events sent while a tab is disconnected are lost. The client compensates by
  invalidating the task list on every disconnect-to-connect transition, which authoritatively re-fetches state. For task
  lifecycle this is correct; for finer event streams (e.g., per-keystroke cursor positions) you would need a
  sequence-number based replay protocol.
- **No client-to-server task creation** — task creation goes through the HTTP `POST /api/tasks` route. WS is for
  notifications and bidirectional streams that already have an HTTP-initiated endpoint.
- **No WS-side rate limiting** — application-level. Server processes are protected by Redis pub/sub fanout limits and
  the OS file-descriptor cap; aggressive abuse handling is out of scope.
- **No protocol versioning** — messages are JSON with discriminated `type`. Forward compatibility comes from clients
  ignoring unknown types. Hard breaking changes (rename a field, drop a kind) are not currently versioned; they require
  a coordinated client deploy.

## Implementation map

| Concern               | File                                                        |
| --------------------- | ----------------------------------------------------------- |
| Connection lifecycle  | `apps/server/src/routes/ws.ts`                              |
| Hub state + routing   | `apps/server/src/lib/ws-hub.ts`                             |
| Heartbeat / sweeper   | Same — `pingTimer`, `sweeperTimer` in `ensureSweeper()`     |
| Lock + heartbeat      | `apps/server/src/lib/task-lock.ts`                          |
| Reconciler            | `apps/server/src/services/task-reconciliation.ts`           |
| Boot wiring           | `apps/server/src/index.ts`                                  |
| Client reconnect      | `packages/app/src/hooks/use-websocket.ts`                   |
| Notification listener | `packages/app/src/components/app-notification-listener.tsx` |
| Browser native        | `packages/app/src/hooks/use-browser-notification.ts`        |
| Preferences           | `packages/app/src/stores/preferences-store.ts`              |
| Wire types            | `packages/common/src/types/ws.ts`                           |

## Further reading

- [Streaming Architecture](./streaming) — what flows through the WS, the data part protocol, resumable SSE
- [Task Orchestration](./task-orchestration) — how a task goes from POST to completed; lock acquisition + heartbeat is
  part of this lifecycle
- [Production Deployment](../operations/production-deployment) — Redis configuration, environment variables, rolling
  deploy mechanics
