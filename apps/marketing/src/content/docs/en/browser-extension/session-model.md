---
title: Session Model
description:
  Three invariants that scope agent access to the user's browser, the session state machine, how Chrome's debugger bar
  fits in, and how the agent is expected to handle scope errors
lang: en
order: 2
---

## Why a session model

BUA gives the agent **remote control of a logged-in browser**. That is a large amount of authority, and the default must
be "no access" with opt-in grants that are visible, time-scoped, and easy to revoke. The extension is the only component
in the system that sees live tabs, live cookies, and live user intent — it is the right place to enforce authorization.

The three invariants below are enforced at the extension, and the backend treats the extension's answer as
authoritative. Every error code from a failed scope check flows unchanged to the agent.

## Three Invariants

### 1 — Per-domain allowlist

The agent may only act on domains the user has explicitly approved. Approval is by **domain** (hostname), not by URL
prefix or path. An approved `mail.google.com` does not grant `docs.google.com`.

Each allowlist entry is persisted in `chrome.storage.local` with:

- `domain` (normalized lowercase)
- `addedAt` (timestamp)
- `defaultTtlMs` (session TTL to apply when this domain becomes active)

Removing an allowlist entry immediately ends any active session on that domain — no grace period, no retries.

### 2 — Time-scoped sessions

Every grant expires. Default TTL is **15 minutes**, configurable per allowlist entry. On each action the extension
checks `Date.now() < session.expiresAt`; expired sessions are cleared and the action returns `session_expired`.

TTL is measured from grant time, not last activity. This is deliberate — a single extended agent run can finish within
one session; a multi-minute agent loop that outlives TTL needs explicit user re-approval.

### 3 — User-initiated kill switch

The user can revoke any session instantly. The popup surfaces every active session (domain, tabId, countdown, action
count) and a **Stop now** button per session; clicking it is final, no confirmation step. Chrome's own yellow debugger
bar exposes a parallel **Cancel** path. Both are detailed under [User-visible surfaces](#user-visible-surfaces).

## Session Identity

Sessions are keyed by **`tabId`**, not by domain. A single domain can host multiple concurrent sessions when the site is
open on more than one tab. This is intentional: it lets the agent work on its own isolated tab while the user continues
browsing the same domain.

### Two creation paths

| Path                    | How                                                                 | Landing tab                               |
| ----------------------- | ------------------------------------------------------------------- | ----------------------------------------- |
| **User-owned session**  | User clicks "Trust this tab" in the popup                           | User's currently-focused tab              |
| **Agent-owned session** | Browser **subagent** calls `open_tab(url)` on an allowlisted domain | New tab inside the BUA window (see below) |

Agent-owned sessions are always created by the browser subagent — the main agent never calls `browser` directly (see
[Browser Tool](../architecture/browser-tool)). The subagent tracks the returned `tabId` and passes it on every
follow-up action.

The two coexist cleanly. CDP commands target a specific tabId, so actions on one session never bleed into the other. The
popup lists every active session with its tabId so the user can stop one without affecting siblings on the same domain.

### Disambiguation when the agent omits `tabId`

Most actions (`click`, `type`, `extract`, …) accept an optional `tabId`. If it's omitted, the extension picks in this
order:

1. Any BUA-owned session (the agent's own tabs are always safe targets).
2. A user-owned session **only if it's the one and only candidate**.
3. Otherwise, fails with `session_not_found` listing the candidates so the agent retries with an explicit `tabId`.

Prompt guidance tells the agent to track `tabId` from `open_tab`'s return value and pass it on every follow-up. Omitting
`tabId` is a convenience for the single-session case, not a guessing game.

## The BUA Window

The BUA window is a dedicated Chrome window the extension creates for agent-initiated browsing. It exists so the agent
can act on logged-in pages **without disturbing the user's main browser**.

Invariants:

- **Hidden by default** — created with `chrome.windows.create({ focused: false, state: "minimized" })`. Never steals
  focus; the user opts in to watching via the popup's **Show** button.
- **Lazy creation** — only spun up on the first agent-initiated `open_tab`. If the agent never opens its own tab, no BUA
  window exists.
- **Auto-collapse** — when the last BUA-owned tab closes, the window is removed so abandoned minimized windows don't
  pile up.
- **Id persisted** — the window id lives in `chrome.storage.local` (`buaWindowId`) to survive service-worker restarts; a
  `chrome.windows.onRemoved` listener forgets it if the user manually closes the window.

Routing rules:

- Agent `open_tab` → BUA window, tab opened with `active: false`, session auto-created.
- Agent `open_tab({ focus: true })` → user's focused window with `active: true`. Use only when the user explicitly asked
  to see the result.
- User-initiated trust (popup Trust button) keeps the session on the user's own tab; BUA window is not involved.

## Lifecycle

A session has two states per `tabId`: `Idle` and `Active`. Sessions are created by **one of two entry paths** (popup
trust → user's tab, or agent `open_tab` → BUA tab). Five exit reasons, one event.

![Session lifecycle](/docs/images/browser-extension-session-lifecycle.svg)

All five termination reasons share the same cleanup path: detach debugger, clear session from storage, fire
`session_ended` with the specific `reason`. If the ended session lived in the BUA window, its tab is closed and the
window auto-collapses when empty. The backend logs the event and fails any pending request tied to that session.

## User-visible surfaces

Two surfaces keep the user in control at all times: Chrome's native debugger bar (system-level, non-suppressible) and
the extension popup (per-session controls). Both trigger the same cleanup path in the background.

### Popup — Stop now

Click **Stop now** on any session card in the popup and the extension:

1. Calls `sessionManager.endSessionByTab(tabId, "user_stopped")` — stops this one session, leaves siblings on the same
   domain alone.
2. Detaches `chrome.debugger` from that tab.
3. If the tab was in the BUA window, closes the tab and collapses the window when it becomes empty.
4. Rejects any in-flight request for that tabId with `internal_error`.
5. Fires `session_ended { domain, reason: "user_stopped" }` to the backend.

No confirm step — the user already decided. Any latency beyond one React re-render is a bug.

### Chrome's debugger bar

Whenever the extension attaches `chrome.debugger` to a tab, Chrome injects a yellow banner that reads **"Zapvol Browser
Bridge is debugging this browser"** with a **Cancel** button. **This is not suppressible** — Chrome intentionally makes
it loud to warn users that a debugger is reading / writing inputs.

Treat this as a feature:

- The user can see — at every moment — that remote control is active.
- Clicking **Cancel** in the banner triggers `chrome.debugger.onDetach`, which the extension treats as a `user_stopped`
  session end — same cleanup path as popup's Stop now.
- No API call or manifest permission removes the banner. Anything a Chrome extension authors claim to "hide" it is
  either violating store policy or targeting an older MV2 flow that's being retired.

Every BUA tool in the industry with local-browser access (Anthropic's computer-use demo, Browser Use's local mode, any
extension-based automation) deals with the same banner. It is the cost of doing real-input automation on the user's own
profile.

## Error-handling contract (agent side)

The agent is expected to treat scope errors as **terminal for the current action** — no silent retries. Each error code
has a specific meaning the agent should surface to the user:

| Error code               | What it means                         | What the agent should do                                     |
| ------------------------ | ------------------------------------- | ------------------------------------------------------------ |
| `scope_violation`        | Target domain not approved            | Stop; tell the user which domain was blocked; ask to approve |
| `session_expired`        | TTL passed                            | Stop; ask the user to re-approve in the extension popup      |
| `session_not_found`      | No active session on that target      | Same as above                                                |
| `tab_not_found`          | Tab was closed                        | Stop or try another tab (`get_tabs` first)                   |
| `element_not_found`      | Selector matched nothing              | Re-`extract` the page; derive a new selector; retry once     |
| `timeout`                | Action did not complete within window | If transient, retry once after `wait_for`; otherwise stop    |
| `debugger_attach_failed` | DevTools / another debugger busy      | Ask user to close DevTools on the tab; don't retry           |
| `invalid_action`         | Schema / action name wrong            | Agent bug — do not retry; report                             |
| `internal_error`         | Unexpected failure                    | Stop; report the error message                               |

This contract is encoded in the `browser` tool's prompt (see `packages/backend/src/agent/tools/browser.tool.ts`), so the
model sees these handling rules every time the tool is loaded.

## Audit log

Every session `start` and `end` is appended to `chrome.storage.local` under the `sessionHistory` key, capped at the most
recent 1000 entries. The Options page renders the log as a reverse-chronological table with:

- **When** — timestamp
- **Event** — `START` or `END` (color-coded)
- **Domain** + tabId
- **Detail** — for `END`: reason, duration, action count

Users can clear the log with a single button (confirm dialog included). The log lives entirely locally; nothing is sent
to the backend beyond the `session_started` / `session_ended` WS events which are logged by the pool
(`browser-bridge.pool.event`) for operational observability.

**Design note:** the audit module (`session-history.ts`) subscribes to a session-manager event bus (`onSessionEvent`)
rather than being called explicitly from every endpoint. This keeps `session-manager.ts` free of audit concerns — if the
log format changes, only one module is touched. TTL-expiry ends (triggered from deep inside `checkScope`) flow through
the same bus, so the log captures every termination path automatically.
