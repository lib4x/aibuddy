---
title: Architecture
description:
  Runtime topology across backend, extension, and CDP target tab; shared pool abstraction; 5-layer extension UI
  mirroring @zapvol/app; data flow end-to-end
lang: en
order: 2
---

## Runtime Topology

Three zones participate on every `browser` tool call: the agent **backend** (server or desktop), the **Chrome
Extension** (MV3 service worker), and the **target tab** (the user's logged-in page).

![Runtime topology](/docs/images/browser-extension-topology.svg)

- **Backend** owns the agent loop. The `browser` tool receives an action, looks up `context.browserBridge`, and calls
  `pool.request(userId, action)`. The pool serializes the request over the live WebSocket to the extension.
- **Extension** owns the enforcement point. `ws-client` receives the request; `session-manager` verifies the allowlist +
  TTL against the target tab's current domain; `action-dispatcher` maps the action to a CDP command and runs it via
  `debugger-controller`.
- **Target Tab** is the real, user-controlled Chrome tab. CDP `Input.dispatchMouseEvent` produces events with
  `event.isTrusted = true`, which is what Gmail, Google Accounts, and most enterprise SaaS require.

Only the background service worker holds the WebSocket. Popup, options, and content scripts relay through it via
`chrome.runtime.sendMessage`, never directly.

## Shared pool — one implementation, two platforms

The backend is cross-platform. The connection pool, per-user bridge factory, and `BrowserBridgeSocket` abstraction all
live in `@zapvol/backend/infra/browser-bridge-{pool,bridge}.ts`:

```ts
export interface BrowserBridgeSocket {
  send(data: string): void;
  close(code?: number, reason?: string): void;
}

export interface BrowserBridgePool {
  isConnected(userId: string): boolean;
  request(userId: string, action: BrowserAction): Promise<BrowserBridgeActionResult>;
  attach(userId: string, ws: BrowserBridgeSocket): void;
  detach(userId: string, reason?: string): void;
  handleMessage(userId: string, raw: string): void;
  getStats(): { connections: number; inFlight: number };
}
```

Both Hono's `WSContext` (server) and the `ws` package's `WebSocket` (desktop Electron main) structurally satisfy
`BrowserBridgeSocket` — no adapter needed. Only the handshake routing differs per platform:

| Platform | Endpoint                  | Auth                                                             |
| -------- | ------------------------- | ---------------------------------------------------------------- |
| Server   | `wss://<host>/ws/browser` | Pairing token returned by `/api/browser-extension/pairing-token` |
| Desktop  | `ws://127.0.0.1:48123`    | Pairing token file in Electron's `userData`                      |

## Extension UI Layering (5 layers)

The extension's popup and options UI strictly mirrors `@zapvol/app`'s Contract → Service → Context → Hooks → UI pattern.
UI components **never** call `chrome.runtime.*` or `chrome.storage.*` directly.

![UI layering](/docs/images/browser-extension-layers.svg)

| Layer    | Path                                     | Role                                                                     |
| -------- | ---------------------------------------- | ------------------------------------------------------------------------ |
| Contract | `src/contracts/bridge-service.ts`        | `BridgeService` interface + `BridgeState` type — single source of truth  |
| Services | `src/services/bridge-service-local.ts`   | Background side: composes `SessionManager` + `WsClient` into the service |
|          | `src/services/bridge-service-runtime.ts` | UI side: proxies every contract method over `chrome.runtime.sendMessage` |
| Context  | `src/context/bridge-context.tsx`         | React provider + `useBridgeService()` injection hook                     |
| Hooks    | `src/hooks/use-bridge-state.ts`          | Live `BridgeState` snapshot via `subscribeState` + `getState`            |
|          | `src/hooks/use-bridge-config.ts`         | Config read / save / clear with loading + error state                    |
|          | `src/hooks/use-allowlist.ts`             | Allowlist list / add / remove with refresh                               |
| UI       | `src/entrypoints/popup/App.tsx`          | Session panel — status, countdown, kill switch                           |
|          | `src/entrypoints/options/App.tsx`        | Connection + allowlist management                                        |

Cross-process messaging (popup ↔ background) is wrapped in two files at the protocol boundary:

- `src/runtime-protocol.ts` — typed request/broadcast shapes, tagged with `kind: "bridge_request" | "bridge_broadcast"`
  to not clash with other extension message buses
- `src/runtime-handler.ts` — background-side `chrome.runtime.onMessage` listener that dispatches into the local service
  and broadcasts state changes back

## End-to-End Data Flow — one `click` action

1. Agent step emits a tool call: `browser({ type: "click", selector: "button[aria-label='Compose']" })`
2. `browser` tool's `execute` calls `context.browserBridge.request(action)`
3. Per-user bridge calls `pool.request(userId, action)` — pool generates a UUID, sends a `request` message over the live
   WS, stores a pending Promise with an action-appropriate timeout
4. Extension's `ws-client` receives the message, validates with `browserBridgeMessageSchema`, routes to the registered
   request handler in `background.ts`
5. `action-dispatcher` resolves the target tab, derives the target domain, and calls
   `sessionManager.checkScope(domain, tabId)`
6. Scope passes → `debuggerController.click(tabId, selector)` attaches if needed, then issues `Input.dispatchMouseEvent`
   (pressed + released) via `chrome.debugger.sendCommand`
7. CDP returns; dispatcher wraps the result, extension sends `response { id, result }` back
8. Pool resolves the pending Promise; agent step resumes with the result

If step 5 fails (e.g., user removed the domain mid-session), the dispatcher returns
`{ error: { code: "scope_violation" } }` — the agent treats this as a terminal error and surfaces it to the user.

### Cancellation

Two independent abort paths reach an in-flight BUA action cleanly:

- **Extension-side** (user-initiated): popup **Stop now** or Chrome's debugger-bar **Cancel** → extension detaches
  the debugger, fires `session_ended`, and any subsequent action on that tab fails with `session_not_found` /
  `scope_violation`.
- **Backend-side** (agent-run cancelled): the AI SDK passes an `AbortSignal` to each tool's `execute`. The
  `browser` tool forwards it to `bridge.request(action, signal)` → `BrowserBridgePool.request` attaches an
  `abort` listener to its pending-request map. When the signal fires, the pool immediately resolves the pending
  promise with `{ error: { code: "internal_error", message: "aborted by caller" } }`, clears the timeout, and
  detaches the listener. Any response that arrives late from the extension is logged and dropped as stray.

Both paths use the same error envelope, so the subagent's error-handling contract applies uniformly — no new
code path in the agent loop.

## State Ownership

| State                                                         | Owner                          | Storage                                            |
| ------------------------------------------------------------- | ------------------------------ | -------------------------------------------------- |
| Pairing config                                                | Extension                      | `chrome.storage.local` key `bridge_config`         |
| Allowlist entries                                             | Extension                      | `chrome.storage.local` key `allowlist`             |
| Active sessions (keyed by tabId; multiple per domain allowed) | Extension                      | `chrome.storage.local` key `activeSessions`        |
| BUA window id                                                 | Extension                      | `chrome.storage.local` key `buaWindowId`           |
| Session audit log (≤ 1000 entries)                            | Extension                      | `chrome.storage.local` key `sessionHistory`        |
| In-flight WS requests                                         | Pool (backend, in-memory)      | Map<userId, Map<requestId, Pending>>               |
| Connection per user                                           | Pool (backend, in-memory)      | Map<userId, WSContext \| WebSocket>                |
| CDP attachment set                                            | `debugger-controller`          | In-memory `Set<tabId>`                             |
| `SessionEvent` subscribers                                    | `session-manager` module-scope | In-memory `Set<listener>` (re-attached on SW wake) |

The background service worker can be terminated by Chrome at any time. When it restarts, the bridge client re-connects
and extension-side state is rehydrated from `chrome.storage.local`. Any agent request in flight at the moment of SW
termination is rejected on the backend side with an `internal_error` — the agent learns of the failure and can choose to
retry or stop.

## Why this shape

- **One contract, two implementations** — keeps the popup and options page honest about their dependency. Swapping the
  runtime for a mock in tests is a single factory call.
- **Pool in shared backend** — `@zapvol/server` and `@zapvol/desktop` both get identical enforcement behavior. Fixing a
  timeout bug in one fixes it everywhere.
- **Scope check in the extension, not the backend** — the extension is the only code that _sees_ the live tab. It can
  enforce "this domain is in allowlist AND this tab is still open" atomically before dispatching. The backend trusts the
  extension's answer and surfaces errors to the agent.
- **One tool, action enum** — mirrors Anthropic's computer-use shape and keeps the prompt tractable (11 actions in a
  single JSON schema the LLM has to understand). Individual tools per action would explode the prompt.
