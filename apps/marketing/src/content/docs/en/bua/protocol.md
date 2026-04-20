---
title: Protocol
description:
  WebSocket message envelope, 11-action discriminated union, error codes, and the protocolVersion handshake between
  extension and backend
lang: en
order: 4
---

## Scope

All extension ↔ backend traffic goes over one WebSocket. Every message is validated on both sides against a single Zod
schema in `@zapvol/common/schemas/browser-bridge.ts`. Client and server agree on one integer `protocolVersion`;
mismatches are rejected at handshake time so in-flight messages never use stale shapes.

The schema is the API. Backend, extension, and the agent tool's `inputSchema` all import from it.

## Handshake

Every connection opens with a `hello` → `ack` / `reject` round trip. The extension does not send any other message until
it receives `ack`.

```mermaid
sequenceDiagram
  participant Ext as Extension
  participant BE as Backend
  Note over Ext,BE: WS connection open
  Ext->>BE: hello (protocolVersion, clientVersion, pairingToken)
  alt version matches and pairing token valid
    BE-->>Ext: ack (protocolVersion, serverVersion)
    Note over Ext,BE: request / response / event flow freely
  else version or token mismatch
    BE-->>Ext: reject (requiredMinProtocolVersion, error)
    BE->>BE: close ws 4001 or 4002
  end
```

A `reject` is terminal. The extension marks the client as `fatal` and stops reconnecting, surfacing the error in the
popup so the user can update the extension or re-pair.

## Message Envelope

Top-level discriminated union, every variant tagged by `type`:

| `type`     | Direction    | Purpose                                                                 |
| ---------- | ------------ | ----------------------------------------------------------------------- |
| `hello`    | ext → server | Handshake with `protocolVersion`, `clientVersion`, `pairingToken`, caps |
| `ack`      | server → ext | Handshake accepted; carries `serverVersion`                             |
| `reject`   | server → ext | Handshake refused; carries `requiredMinProtocolVersion` + `error`       |
| `request`  | server → ext | Agent action; carries unique `id` + `action` discriminated union        |
| `response` | ext → server | Response to a `request`; carries `id` and either `result` or `error`    |
| `event`    | ext → server | Unsolicited: `session_started`, `session_ended`, `permission_denied`, … |

`request` IDs are UUIDv4 strings generated on the backend; the extension never invents IDs. Every pending request is
tracked in the pool with an action-appropriate timeout.

## Action Schema (aligned with Browser Use)

Single `browser` tool, one action per call. Each action is a discriminated variant with its own params.

| Action       | Params                                                                  | Returns                                                           |
| ------------ | ----------------------------------------------------------------------- | ----------------------------------------------------------------- |
| `navigate`   | `url` (must match session domain), optional `tabId`                     | `{ ok: true }`                                                    |
| `click`      | `selector`, optional `tabId`                                            | `{ ok: true }`                                                    |
| `type`       | `selector`, `text`, optional `tabId`                                    | `{ ok: true }`                                                    |
| `press_key`  | `key` (`Enter`, `Tab`, `Escape`, arrows, …)                             | `{ ok: true }`                                                    |
| `scroll`     | `direction` (`up` / `down`), optional `amount`                          | `{ ok: true }`                                                    |
| `screenshot` | optional `fullPage`                                                     | `{ dataUrl }` base64 PNG                                          |
| `extract`    | optional `selector` (omit → full page)                                  | `{ text, html }`                                                  |
| `wait_for`   | `selector`, optional `timeoutMs` (default 10s, max 60s)                 | `{ ok: true }`                                                    |
| `get_tabs`   | none                                                                    | `Array<{ tabId, url, title, domain }>` — allowlist-filtered       |
| `open_tab`   | `url` (domain must be in allowlist), optional `focus` (default `false`) | `{ tabId, windowId, domain, expiresAt }` — auto-creates a session |
| `close_tab`  | `tabId`                                                                 | `{ ok: true }`                                                    |

Rules:

- **One action per call.** Multi-step flows = multiple tool calls. Keeps retry / cancel semantics simple.
- **Every action's target domain must be in the active session**, except `get_tabs` (metadata only) and `open_tab`
  (which bootstraps a session; it only requires the domain in the allowlist, not a prior session).
- **`open_tab` routes into the BUA window by default** — a dedicated minimized, unfocused Chrome window so the user's
  main browser isn't disturbed. Set `focus: true` only when the user explicitly asked to see the tab. See
  [Session Model — BUA Window](./session-model#the-bua-window).
- **Same domain can host multiple sessions** (one on the user's tab, one on a BUA tab). Sessions are keyed by `tabId`,
  so non-navigate actions should pass the `tabId` returned by `open_tab`. Omitting `tabId` lets the extension pick,
  preferring BUA-owned sessions — see [Session Identity](./session-model#session-identity).
- **Agent must validate input via the same schema before sending.** The backend tool calls `browserActionSchema.parse`
  (via `zodSchema`) inside AI SDK; the extension re-validates incoming messages with the full envelope schema.

## Errors

`response.error` and `reject.error` both carry the same shape:

```ts
{ code: BrowserBridgeErrorCode, message: string }
```

Codes:

| Code                     | When                                                                                   |
| ------------------------ | -------------------------------------------------------------------------------------- |
| `scope_violation`        | Target domain not in allowlist / active session                                        |
| `session_expired`        | TTL passed between request and dispatch                                                |
| `session_not_found`      | No active session for the resolved target                                              |
| `tab_not_found`          | Specified `tabId` closed or never existed                                              |
| `element_not_found`      | `selector` matched 0 elements for `click` / `type` / `extract`                         |
| `timeout`                | `wait_for` timeout OR round-trip exceeded the action-specific pool timeout             |
| `debugger_attach_failed` | `chrome.debugger.attach` rejected (DevTools open on same tab, another debugger active) |
| `invalid_action`         | Message failed schema validation or unknown action                                     |
| `internal_error`         | Catch-all — send failure, extension crash, unexpected state                            |

Every code means **do not retry the exact same request**. `scope_violation` + `session_expired` + `session_not_found`
are user-authorization failures; the agent should stop and ask the user to re-approve. `element_not_found` means the
selector is wrong; the agent should re-extract the page and compute a new selector. `timeout` can be retried only if the
root cause is transient (e.g., slow page load — pair with `wait_for`).

## Events

Unsolicited `event` messages flow extension → backend. Backend logs them today; future iterations may forward them to
the agent's context (e.g., inject a `session_ended` notification mid-run).

| Event               | Fields                                                                               |
| ------------------- | ------------------------------------------------------------------------------------ |
| `session_started`   | `domain`, `tabId`, `expiresAt`                                                       |
| `session_ended`     | `domain`, `reason` (`expired` / `user_stopped` / `tab_closed` / `extension_reload`)  |
| `permission_denied` | `domain`, `attemptedAction` — emitted when the extension blocks an out-of-scope call |
| `tab_closed`        | `tabId` — for auditing (paired with `session_ended` when relevant)                   |

The discriminated union is extensible: new event variants (e.g., `user_task_trigger` for page-initiated agent runs) slot
in without a protocol bump if they're purely additive and non-load-bearing.

## Versioning discipline

`BROWSER_BRIDGE_PROTOCOL_VERSION` is currently `1`. Bump it when a message variant changes shape, a field becomes
required, or semantics shift in a way the extension cannot detect at runtime.

When bumping:

1. Increment the constant in `@zapvol/common/src/schemas/browser-bridge.ts`.
2. Keep the previous version working on the server for at least one release — accept both `hello.protocolVersion` values
   and branch internally, or maintain two parallel schemas.
3. Set the server's `requiredMinProtocolVersion` to the previous-supported version so older extensions stay paired.
4. After one release, raise `requiredMinProtocolVersion` to the new value. Old extensions get a clean `reject` telling
   them to update.

Pure additions — a new `action` variant, a new `event` type, a new optional field — do **not** require a version bump so
long as old extensions receiving them can safely ignore.
