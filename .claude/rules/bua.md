# Browser Extension Development (BUA)

Chrome MV3 extension at `apps/bua/`. Its role is **Browser Use Agent (BUA)**: the Zapvol agent uses it as a
remote-controlled appendage inside the employee's **already-logged-in Chrome**, so it can reach sites whose session
cookies the agent itself does not have (Gmail, internal portals, company SaaS, …).

> **Internal tool, UX-first.** BUA is deployed to employees, not public users. The design optimizes for silent,
> zero-friction execution — no per-domain consent prompts, no session countdown, no approval gates. Safety comes from
> **full audit trail + one-click global stop + clean lifecycle cleanup**, not from gatekeeping UI. See "Internal-first
> UX posture" below for what changes and what stays.

## Internal-first UX posture

Employees don't need to gate each agent action behind a consent prompt — they need their job done. The design bakes in
**three invariants** tuned for internal use:

1. **Full audit trail** — every session start and end is appended to an append-only log (`sessionHistory`, 1000
   entries, surfaced in Options). End entries carry the reason, duration, and `actionCount` so activity is
   summarised per session. In parallel, lifecycle WS `event` messages (`session_started`, `session_ended`,
   `domain_blocked`, `tab_closed`, `global_stop`) flow to the server for operational observability, and the backend's
   `task_milestone` events record per-action outcomes separately. Accountability is post-hoc, not pre-consent.
2. **User-initiated global kill** — the popup exposes a single red "Stop all" button that immediately detaches every
   active debugger and ends every session. Always one click away. This is the only interactive safety control the user
   ever needs to reach for.
3. **Clean lifecycle** — sessions end automatically on tab close, system idle (30 min), screen lock, `chrome.debugger`
   yellow-bar Cancel, and SW unload. No TTL countdown; the agent runs until the work is done or the user intervenes.

Chrome will still show its yellow "Zapvol Browser Bridge is debugging this browser" bar whenever `chrome.debugger` is
attached. **This is not removable from extension code** — it is Chrome's non-negotiable safety signal and the only
kill-switch Chrome itself enforces. Document it in onboarding ("this bar means BUA is active; click Cancel to stop
immediately") but do not attempt to hide or work around it.

### What is deliberately *not* here

- **No per-domain allowlist UI.** Any domain is implicitly allowed. A **domain blocklist** exists in Options (empty by
  default) for explicit deny cases — banking, payroll, compliance-sensitive tools — and is enforced before every action.
- **No Approve / Trust buttons anywhere.** The popup is an activity monitor, not an authorization center.
- **No TTL countdown.** Sessions live as long as the tab is open and the system is active. Idle and lock still clean up.
- **No "Trust this site" floating-ball prompt.** The floating ball renders only when the agent is actively working on
  the tab; idle state is invisible to the user.

### Security model without consent UI

The threat model is **"protect employees from bugs and the company from incidents"**, not "protect users from the
agent". Defenses remaining:

- **Chrome yellow bar** — user always sees when debugger is attached, one click to kill.
- **Domain blocklist** — prevents agent from touching enumerated-sensitive domains even if instructed to.
- **Global kill switch** — one click detaches all, always visible in popup.
- **Audit log** — every action + session event, surfaced in Options and streamed to server.
- **`externally_connectable` + apex-domain validation** — pair message still strictly validated; only the *consent
  layer* on top is removed, not the *pairing layer* underneath. Attacker-controlled WS endpoints are still blocked.
- **Anti-webdriver script** — still injected on every page to keep real input events authentic.

**Do not add consent-layer UI back.** If a future request asks for "just a small approval dialog", push back — that is
the design choice this document exists to prevent. Accountability is post-hoc by design.

## Runtime Model — What's Different From Web / Desktop

| Concern           | Web / Desktop             | Browser Extension (BUA)                                                  |
| ----------------- | ------------------------- | ------------------------------------------------------------------------ |
| Execution context | Single process / Electron | Service worker (background) + isolated-world content scripts             |
| Lifecycle         | Persistent                | Background terminates on idle; content scripts die on navigation         |
| Action mechanism  | Direct code               | **`chrome.debugger` + CDP** for real input (`Input.dispatchMouseEvent`,  |
|                   |                           | `Input.dispatchKeyEvent`), content script as auxiliary DOM reader        |
| Storage           | PostgreSQL / SQLite       | `chrome.storage.local` / `.session` only                                 |
| Networking        | `fetch()` anywhere        | Only background owns WebSockets; content scripts relay via `sendMessage` |
| CSP               | Looser                    | Strict — no remote `<script>`, no `eval`, no inline event handlers       |
| Dependencies      | Workspace packages freely | Only `@zapvol/common`; no Node built-ins                                 |

## Package Layout

All source lives under `src/` to match the rest of the monorepo. WXT's `srcDir: "src"` relocates entrypoints, public/,
and assets/ accordingly.

```
apps/bua/
  wxt.config.ts              # srcDir: "src"; manifest permissions; auto-icons config
  tsconfig.json              # extends .wxt/tsconfig.json; strict + erasableSyntaxOnly
  eslint.config.js           # flat config; webextensions globals + react-hooks
  package.json               # workspace: "@zapvol/bua"; scripts: dev / build / zip / compile / lint
  src/
    entrypoints/             # WXT auto-registers each entry in the manifest
      background.ts          #   service worker — session manager + WS client + CDP driver + BUA window + audit
      floating-ball.content/ #   in-page overlay, rendered only while agent is working on the tab (task launcher + session strip)
      command-palette.content/ #   Cmd/Ctrl-K in-page prompt that fires user_task_trigger
      popup/                 #   toolbar popup (activity monitor + global kill + BUA window controls)
      options/               #   settings page (connection + domain blocklist + audit log)
      sidepanel/             #   live task progress panel
    contracts/
      bridge-service.ts      # BridgeService interface + BridgeState type (UI ↔ runtime contract)
    services/
      bridge-service-local.ts    # background-side impl: direct SessionManager + WsClient + BuaWindow
      bridge-service-runtime.ts  # UI-side impl: proxy over chrome.runtime.sendMessage
    context/
      bridge-context.tsx     # BridgeProvider + useBridgeService()
    hooks/
      use-bridge-state.ts    # getState + subscribeState live snapshot
      use-bridge-config.ts   # read/save/clear BridgeConfig with loading & error
      use-blocklist.ts       # list/add/remove domains from the deny-list
      use-session-history.ts # list/clear session audit log for Options page
    action-dispatcher.ts     # BrowserAction → scope check → BUA routing → CDP command → protocol result
    bridge-config.ts         # chrome.storage.local facade for serverUrl + pairingToken
    bua-window-manager.ts    # dedicated minimized/unfocused window for agent-opened tabs
    debugger-controller.ts   # wraps chrome.debugger.attach/detach/sendCommand per CDP action
    lib/
      obstacle-detect.ts     # pure-function page-obstacle classifier (5 stacked layers over url/title/markdown/AX tree)
      dom-stability.ts       # post-action MutationObserver settle + SPA-route-change detection (urlChanged signal)
      tab-lock.ts            # per-tab serial promise chain — concurrent same-tab dispatches queue, cross-tab stays parallel
    idle-session-guard.ts    # chrome.idle: revoke as system_idle (30m) or screen_locked (immediate)
    runtime-handler.ts       # background chrome.runtime.onMessage → service method; broadcast state
    runtime-protocol.ts      # popup ↔ background message shapes (kind-tagged namespace)
    session-history.ts       # append-only audit log keyed off session-manager's event bus
    session-manager.ts       # per-tab sessions + blocklist + scope check + SessionEvent bus (no TTL)
    ws-client.ts             # connect + handshake + exponential reconnect + schema-validated router
    public/
      zapvol.svg             # UI-facing logo (referenced as /zapvol.svg at runtime)
    assets/
      logo.svg               # single source for manifest icons — rasterized by @wxt-dev/auto-icons
    globals.css              # @import "tailwindcss"
```

## Process Topology

```
Extension runtime
├── background.ts        service worker, singleton, auto-terminates on idle
│                        ├─ sole owner of the WebSocket to server/desktop
│                        ├─ attaches/detaches chrome.debugger per active session
│                        └─ enforces domain blocklist + writes audit log before every action
├── content scripts      one instance per tab, isolated world, DOM access
│                        └─ talks to background via chrome.runtime.sendMessage
├── popup                transient UI, spawned on toolbar click
│                        └─ renders recent-activity stream + global kill switch
└── options page         persistent tab UI, settings + blocklist + audit log
                         └─ writes to chrome.storage.local
```

The background is authoritative for everything that touches state or the socket. Content scripts are thin readers. Popup
/ options are presentational; they subscribe to background state via the `BridgeService` contract (see next section).

## UI Layering (mirrors `.claude/rules/client.md`)

Popup and options must not call `chrome.runtime.*` or `chrome.storage.*` directly from components. The same 5-layer
pattern from `@zapvol/app` applies:

```
contracts/bridge-service.ts            Interface + state shape (SSOT)
            ↓
services/bridge-service-{local,runtime}.ts    Two implementations: background direct, UI proxy over runtime
            ↓
context/bridge-context.tsx             BridgeProvider + useBridgeService() injection
            ↓
hooks/use-{bridge-state,bridge-config,blocklist}.ts   Component-facing subscribe / get / mutate
            ↓
entrypoints/{popup,options}/App.tsx    Consume hooks only — no chrome.* in component files
```

**Rules:**

- UI components (`entrypoints/*/App.tsx`) never import `chrome.*` or `browser.*` directly. They go through a hook.
- `contracts/bridge-service.ts` is the SSOT for what UI can do. Both implementations (`local` and `runtime`) must
  satisfy it, enforced by TypeScript `implements` (factory return type annotated as `BridgeService`).
- `runtime-handler.ts` on background exposes the same contract to UI over `chrome.runtime.sendMessage`; it is
  effectively a bridge from the runtime protocol to the local service. Symmetric with `apps/server/src/routes/` wrapping
  a service.
- When adding a new capability: extend the contract, implement on both sides, add a hook. Don't add a one-off
  `sendMessage` call in a component.

## How agents reach BUA — the built-in subagent wrapper

The main agent does **not** call the `browser` tool directly. Instead, `browser` is the private toolkit of a built-in
subagent (`type: "browser"`), accessed via the standard `task` tool:

- Main agent's prompt surface: `task({ subagent_type: "browser", description, prompt })`
- Main agent's loadout: `browser` is stripped via `INTERNAL_ONLY_TOOLS` in
  `packages/backend/src/agent/subagents/index.ts`
- Subagent definition: `packages/backend/src/agent/subagents/browser-subagent.ts` — `toolKeys: ["browser", "complete"]`
- Subagent runs in an isolated `ZapvolContext` (parent's conversation history NOT inherited), with `browserBridge`
  propagated from the parent so the subagent can actually drive the extension

**Why**: BUA's useful unit is a ReAct loop (extract → reason → click → extract → …, often 10-20 steps). Exposing the raw
tool to the main agent means every one of those steps re-sends the main dialogue context — cost grows with
main-conversation length. Wrapping in a subagent keeps the main context clean: one tool call in, one summary out.

**Tier gating**: a tier's `allowedTools` still contains `"browser"` as the gate — if present, the subagent is
registered; if absent, it's not. The main-agent filter respects the same list (strips the tool key but does not disable
subagent registration).

**Feature flag rollback**: set `ENABLE_BUILTIN_BROWSER_SUBAGENT=false` to restore pre-change behavior (main agent gets
the `browser` tool back, subagent disappears). Emergency use only.

**Prompt split**: `BROWSER_TOOL_PROMPT` in `browser.tool.ts` is role-neutral — it describes actions, selector authoring,
and error codes mechanically. Role-specific orchestration (delivery via `complete`, terminal-error escalation semantics)
lives in the subagent's `instructions` (`BROWSER_SUBAGENT_INSTRUCTIONS` in `browser-subagent.ts`).

**Cancellation**: `BrowserBridge.request(action, signal?)` accepts an optional `AbortSignal`. The `browser` tool's
`execute` destructures `{ abortSignal }` from the AI SDK's second arg and forwards it; the pool resolves any aborted
pending request with `internal_error "aborted by caller"` and removes the listener. This means agent-run cancellation
doesn't wait out the 30-second pool timeout — in-flight BUA actions clean up within a tick.

## Action Schema (aligned with Browser Use)

The subagent dispatches actions via a **single `browser` tool** whose input is a discriminated-union `action` parameter.
Schemas live in `@zapvol/common/src/schemas/browser-bridge.ts`. Naming mirrors the
[Browser Use](https://github.com/browser-use/browser-use) project to reduce cognitive load for anyone who has used it.

| Action                                            | Purpose                                                                                                                                          | Target-tab lifecycle                            |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------- |
| `navigate(url, tabId?)`                           | Load URL in the target tab. With multi-session per domain, pass `tabId` explicitly to disambiguate                                               | Auto-creates session on first action if none    |
| `click({selector\|uid}, tabId?)`                  | Real click via CDP `Input.dispatchMouseEvent`. **Prefer `uid`** from the last `extract`'s `elements`; `selector` is the fallback                 | Auto-create on first action                     |
| `type({selector\|uid}, text, tabId?)`             | Real keystrokes via CDP `Input.insertText`; same uid/selector rule                                                                               | Auto-create on first action                     |
| `hover({selector\|uid}, tabId?)`                  | Mouse-move via CDP to expose dropdowns / tooltips that only render on hover                                                                      | Auto-create on first action                     |
| `evaluate(expression, tabId?)`                    | Run JS expression in page, return value. Wrapped in arrow-IIFE — use `return`. Auto-dismisses any dialog triggered during the call               | Auto-create on first action                     |
| `press_key(key, tabId?)`                          | Dispatch a named key                                                                                                                             | Auto-create on first action                     |
| `scroll(direction, amount?, tabId?)`              | Scroll via CDP                                                                                                                                   | Auto-create on first action                     |
| `screenshot(fullPage?, tabId?)`                   | Capture PNG/JPEG via CDP `Page.captureScreenshot`                                                                                                | Auto-create on first action                     |
| `extract(selector?, tabId?)`                      | Returns `{ text, markdown, elements, obstacle? }` — markdown + AX-tree uid'd elements + optional login/CAPTCHA/denied verdict                    | Auto-create on first action                     |
| `wait_for({selector\|uid}, timeoutMs?, tabId?)`   | Poll until visible or timeout                                                                                                                    | Auto-create on first action                     |
| `get_tabs()`                                      | List tabs with their URL/title, minus any blocklist-matching                                                                                     | No (metadata only)                              |
| `open_tab(url, focus?)`                           | Open a new tab + auto-create session. Lands in the BUA window by default; `focus: true` opens in the user's main window                          | Creates session + tab in one shot               |
| `close_tab(tabId)`                                | Close the tab (ends its session)                                                                                                                 | Ends session                                    |

**Rules:**

- One tool, one action per call. The agent plans multi-step sequences by calling the tool repeatedly.
- Every call round-trips through `BrowserBridge.request()`. Never add side channels.
- **Sessions are auto-created on first action** on a tab. There is no "grant" or "approval" step — the first action
  itself is the session trigger. Subsequent actions on the same tab reuse that session until one of the lifecycle end
  conditions fires (see Session Model).
- The extension rejects any action whose target domain is on the blocklist with `error.code = "domain_blocked"`. The
  agent must treat this as a terminal error — do not retry on a different tab or via a different action.
- `session_not_found` still fires when the caller references a `tabId` that was closed or never existed, or when
  multi-session disambiguation is ambiguous (see Session Model). Retry with a valid / explicit `tabId`.

### uid vs selector — the default loop

`extract` returns `elements: { uid, role, name?, value? }[]` drawn from Chrome's accessibility tree.
uids are `e0` / `e1` / … — short cache keys into the extension's per-tab element map, repopulated on
every `extract` and invalidated on `Page.frameNavigated`. The ReAct loop is:

1. `extract` → read `markdown` for understanding, scan `elements` for the right uid.
2. `click({ uid: "e3" })` / `type({ uid: "e5", text: "…" })` — no selector authoring needed.
3. After a click that mutates the DOM, re-`extract` before the next targeted interaction.

Use `selector` only when (a) the target isn't in `elements` (non-interactive anchor, custom role), or
(b) the page doesn't expose a useful AX tree. uids are preferred because they survive class-name churn
and are 2–3 characters instead of a selector string.

Stale-uid behaviour: if the agent calls `click({ uid: "e7" })` after navigation cleared the cache, the
extension returns `error.code = "element_stale"`. Agent must `extract` again — do not retry the same uid.

## Session Model

A **session** = `{ tabId, domain, startedAt, lastActionAt, actionCount }` persisted in `chrome.storage.local`.
Sessions are **bookkeeping for debugger attach lifecycle + audit**, not consent tokens. There is no `expiresAt`, no
`ttlMs`, no TTL roll-forward.

### Primary key is `tabId`, not `domain`

The same domain can host **multiple concurrent sessions** — e.g. the user has Gmail open in their main window
(session S1 on tab T1) while the agent runs its own Gmail session in the BUA window (session S2 on tab T2). The two
are isolated: agent actions on T2 never touch T1.

Use the right API for the scope of the operation:

| Scope                          | API                                                                                          |
| ------------------------------ | -------------------------------------------------------------------------------------------- |
| Lookup by tab                  | `getSessionByTab(tabId)`                                                                     |
| Lookup by domain (may be many) | `listSessionsForDomain(domain)`                                                              |
| End one specific session       | `endSessionByTab(tabId, reason)`                                                             |
| End every session on a domain  | `endAllSessionsForDomain(domain, reason)` — for blocklist-add paths and global kill fan-out  |
| End every session everywhere   | `endAllSessions(reason)` — popup "Stop all" button                                           |

UI filters, dispatcher fallback selection, and hooks must key on `tabId`. Dispatcher fallback when `tabId` is omitted:
**prefer a BUA-owned session**, fall back to a single user-owned session, and refuse to guess when multiple user-owned
candidates exist (returns `session_not_found` listing the candidates so the agent can retry with an explicit `tabId`).

### Lifecycle

Sessions are created **implicitly on first action**:

1. Agent sends an action for `tabId=T` on `domain=D`.
2. Dispatcher checks the domain blocklist. If `D` matches, reject with `domain_blocked` — terminal error, no session
   created.
3. If no session exists for `T`, dispatcher auto-creates one (`startSession(T, D)`), attaches `chrome.debugger`, and
   appends a `start` event to the audit log.
4. Action executes; `lastActionAt` + `actionCount` updated.
5. Subsequent actions on `T` reuse the session until one of the end conditions below fires.

There is **no user approval step**. The old `approveCurrentTab` / "Trust current tab" paths are removed.

Sessions end on:

- **Tab close** (`chrome.tabs.onRemoved`) — the normal path for one-off tasks. `reason: "tab_closed"`.
- **System idle 30 min or screen lock** (`idle-session-guard.ts` watching `chrome.idle`) — employee walked away;
  revoke ALL active sessions. `reason: "system_idle"` or `"screen_locked"` — kept distinct in audit log because the
  security posture differs (inferred "might be gone" vs explicit "I'm gone").
- **Debugger yellow-bar Cancel** — user clicks Cancel → `chrome.debugger.onDetach` → end session with
  `reason: "user_stopped"`. The `attached` in-memory set must also be cleared on this path.
- **Popup "Stop all"** — nuclear option; fan out via `endAllSessions` and detach every debugger.
- **Blocklist addition** — adding a domain to the blocklist triggers `endAllSessionsForDomain` for that domain.
- **Extension reload / SW unload** — transient; sessions reconcile on SW wake via `reconcileSessions()`.

On destruction: background calls `chrome.debugger.detach(tabId)` (idempotent), WS sends `session_ended`, any
in-flight actions for that tab receive `error.code = "session_not_found"`, and if the tab lived in the BUA window
its host tab is removed and the window auto-collapses when empty. All termination paths converge on
`handleSessionExpired` / `handleTabClosed` in `background.ts` so audit log + WS event shape stay consistent
regardless of trigger.

**No TTL means no `chrome.alarms` for timer-based expiry.** `session-expiry-scheduler.ts` is deleted in the UX-first
refactor. Lifecycle is event-driven (tab-close / idle / detach / stop); the only timer left is `chrome.idle`'s 30-min
threshold, which Chrome manages internally.

### Audit log

Every session `start` and `end` is appended to `chrome.storage.local` (key `sessionHistory`), capped at 1000
entries, rendered in the Options page. End entries carry `reason`, `durationMs`, and `actionCount` so a finished
session can be reconstructed at session-level granularity. Per-action dispatches are **not** separately entered in
the local audit log — the session's running `actionCount` plus the backend's `task_milestone` WS stream provide
per-action traceability. Subscribers register via `onSessionEvent` — do not put audit concerns into
`session-manager.ts` directly; the event bus keeps layers decoupled. The audit log is the **primary local
accountability mechanism** and must never be disabled or feature-flagged off, even for Demo or "clean-run" modes.
Lifecycle WS events (`session_started` / `session_ended` / `domain_blocked` / `tab_closed` / `global_stop`) are
forwarded to the server by a single `onSessionEvent` subscriber in `background.ts` for operational observability.

## BUA Window

The **BUA window** is a dedicated Chrome window owned by the extension for agent-initiated browsing. It exists so the
agent can act on logged-in pages without disrupting the user's main browser.

### Invariants

- **Hidden by default** — created with `chrome.windows.create({ focused: false, state: "minimized" })`. Never steals
  focus. The user opts in to watching via the popup's **Show** button.
- **Lazy creation** — only spun up on the first agent-initiated `open_tab`. If the agent never opens its own tab, no BUA
  window exists.
- **Auto-collapse** — when the last BUA-owned tab closes, `closeIfEmpty()` removes the window so abandoned minimized
  windows don't pile up.
- **Window id persisted** in `chrome.storage.local` (key `buaWindowId`) to survive service-worker restarts; a
  `chrome.windows.onRemoved` listener forgets the id when the user manually closes the window.

### Routing rules

- Agent-initiated `open_tab` → `buaWindow.openTab(url)` → BUA window, `active: false`, auto-session.
- `open_tab` with `focus: true` → user's focused window with `active: true` — explicit opt-in, use sparingly (only when
  the user's own message implied "open this so I can see it").
- User-initiated task on the currently-focused tab (via command-palette) lands the session on that user tab; BUA window
  is not involved.
- **Never** `chrome.tabs.create({ active: true })` from an agent path — route through `buaWindow.openTab()` so the
  non-intrusive invariant holds.

## Communication Protocol

Schemas live in `@zapvol/common/src/schemas/browser-bridge.ts`. Every message carries `protocolVersion: number`.
Correlation via `id: string` on request/response pairs.

Message kinds:

- `hello` — extension → server handshake (`protocolVersion`, `clientVersion`, `capabilities`)
- `ack` / `reject` — server → extension (`reject` carries `requiredMinProtocolVersion` + human-readable error)
- `request` — server → extension, `{ id, action }` where `action` is the Action Schema discriminated union
- `response` — extension → server, `{ id, result | error }`
- `event` — extension → server, unsolicited: `session_started`, `session_ended`, `domain_blocked`, `tab_closed`,
  `action_dispatched` (audit-stream), `global_stop` (popup kill fired)

When introducing a **breaking** change: bump `protocolVersion`, keep the previous version working one release, have the
server reject clients below `requiredMinProtocolVersion`.

### Pairing security

The web app pairs the extension by sending `{ kind: "pair", token, serverUrl }` via
`chrome.runtime.sendMessage` (gated by `externally_connectable.matches`). Two layers protect the WS endpoint:

1. **Sender origin** — Chrome verifies the message comes from a whitelisted origin (localhost dev or `app.zapvol.com`).
2. **Apex-domain match** — `isPairServerUrlAllowed` in `background.ts` requires the `serverUrl` hostname to share an
   apex with `sender.origin` (or both be local). This means even an XSS-injected script on the trusted origin cannot
   smuggle in a `serverUrl` pointing to an attacker-controlled WS server. To allow a new prod domain, update both the
   `EXTERNALLY_CONNECTABLE_MATCHES` list and the apex-policy in the helper.

## Storage

| Purpose                   | API                                       | Notes                                                                              |
| ------------------------- | ----------------------------------------- | ---------------------------------------------------------------------------------- |
| Server URL, pairing token | `chrome.storage.local` (`bridge_config`)  | Never `sync` — tokens must not replicate                                           |
| Domain blocklist          | `chrome.storage.local` (`blocklist`)      | Keyed by domain; empty by default. Enforced before every action; blocklist-add fans out via `endAllSessionsForDomain` |
| Active sessions           | `chrome.storage.local` (`activeSessions`) | Keyed by tabId; multiple per domain allowed; writes serialized via in-memory lock. Shape: `{ tabId, domain, startedAt, lastActionAt, actionCount }` — no TTL fields |
| BUA window id             | `chrome.storage.local` (`buaWindowId`)    | Survives SW restart; reconciled against `chrome.windows.get`                       |
| Session audit log         | `chrome.storage.local` (`sessionHistory`) | Append-only, capped at 1000 entries, rendered in Options. Records every start/end/action-dispatch/blocklist change |
| Ephemeral state           | `chrome.storage.session`                  | Cleared on browser restart, survives SW restart                                    |

**Never** use module-scope variables in `background.ts` for post-restart-needed state — the service worker dies.
**Never** add TTL / expiry alarm storage back — lifecycle is event-driven in the UX-first model.

## Icons

- Toolbar / `manifest.icons`: PNG only in Chrome. Single source at `assets/logo.svg` → **`@wxt-dev/auto-icons`**
  rasterizes to 16/32/48/128. Never commit hand-sized PNGs.
- Popup / options UI: SVG in `public/` → `<img src="/zapvol.svg">`. Works inside extension HTML.

## Build / Package / Distribute

Three stages, do not skip to 3:

| Stage          | Produced by                                     | Distributed via                                         | Auto-update     |
| -------------- | ----------------------------------------------- | ------------------------------------------------------- | --------------- |
| 1. Development | `pnpm dev:ext` → `.output/chrome-mv3/` unpacked | `chrome://extensions` → Load unpacked                   | Manual reload   |
| 2. Internal    | `pnpm --filter @zapvol/bua zip`                 | GitHub Release / internal link                          | User reinstalls |
| 3. Public      | Same zip                                        | Chrome Web Store (+$5 reg, privacy policy, review 1–7d) | Store handles   |

**Distribution reality check.** BUA is internal-only. Stage 3 (Chrome Web Store) is **not** the target — an internal
tool with `<all_urls>` + `debugger` + silent execution would fail Web Store review on its face. Ship via Stage 2
(internal zip → GitHub Release / IT-managed private listing). If a public variant is ever needed, it must add back the
consent UI layer this document removes — that is a separate product, not a reconfiguration of this one.

## Adding a New Action

1. **Schema** — extend the action union in `@zapvol/common/src/schemas/browser-bridge.ts`; export refined type. Add an
   entry to `browserBridgeErrorCodeSchema` if a new failure mode is introduced.
2. **Extension handler** — implement the command in `src/debugger-controller.ts` via CDP calls (or inject a
   content-script message to an existing `*.content/` entry if it's DOM-only); validate params via the schema
3. **Dispatcher** — add a `case` to `src/action-dispatcher.ts`'s `executeAction` switch. If the action needs tab
   selection semantics beyond the defaults, extend `resolveTabAndDomain` / `pickPreferredSession` accordingly
4. **Backend tool** — wire the new action into the `browser` tool's action dispatcher in
   `packages/backend/src/agent/tools/browser.tool.ts`; add a prompt description snippet. If the action creates or ends
   sessions, call `notifySessionStarted` / `notifySessionEnded` so the WS + audit log + UI stay in sync
5. **Server/desktop infra** — `BrowserBridge.request()` is generic; usually no change needed
6. **Version** — if breaking (param shape change, new required field, error-code semantics), bump
   `BROWSER_BRIDGE_PROTOCOL_VERSION` + server-side `requiredMinProtocolVersion`
7. **Test** — exercise against a real site in dev mode; verify blocklist rejection on a blocked domain
   (`domain_blocked`) and the multi-session disambiguation path (same domain on a user tab + BUA tab returns
   `session_not_found` when `tabId` omitted and candidates are ambiguous)

## Adding a New Entrypoint

1. Create `src/entrypoints/{name}/index.html` (+ `main.tsx`, `App.tsx`) or `src/entrypoints/{name}.ts` for scripts
2. WXT auto-detects — no manifest edit needed
3. If it's a content script with custom matches: `defineContentScript({ matches, runAt, main })`
4. If it needs extra permissions: add to `wxt.config.ts → manifest.permissions` (keep minimal — the BUA manifest is
   already broad)
5. For UI entrypoints, wrap `main.tsx` in `<BridgeProvider service={createRuntimeBridgeService()}>` so any hook inside
   the app can reach the background service
6. Run `pnpm --filter @zapvol/bua compile` to typecheck

## Adding a New UI Capability (no runtime change)

1. **Contract** — extend `src/contracts/bridge-service.ts` with the new method
2. **Local service** — implement in `src/services/bridge-service-local.ts` using background-side deps
3. **Runtime service** — add proxy method in `src/services/bridge-service-runtime.ts` that sends the new request type
4. **Protocol** — add the new variant to `src/runtime-protocol.ts`
5. **Handler** — add the matching `case` in `src/runtime-handler.ts`
6. **Hook** — add `src/hooks/use-xxx.ts` that calls the contract method
7. **UI** — consume the hook in `src/entrypoints/{popup,options}/App.tsx`. **Never** `sendMessage` directly.

## Coding Conventions (inherit from project)

- **Factory functions** over classes (`createWsClient()`, `createDebuggerController()`)
- **Functional React** — function components + hooks only
- **kebab-case** filenames
- **Strict TS** with `erasableSyntaxOnly` — no enums / namespaces / parameter properties
- **Tailwind 4** only — no inline styles, no CSS modules
- **Lucide** icons, but beware bundle size in popup — import individually
- **i18n deferred** — do NOT import `@zapvol/app/i18n`; use a small local `src/strings.ts` or `chrome.i18n` when needed

## Common Pitfalls

- **Service worker terminated → debugger still attached?** No — Chrome auto-detaches when the SW dies. But you lose
  session state; always reconcile from `chrome.storage.local` on wake.
- **Content-script fake clicks fail `isTrusted` checks.** Don't try to work around this — route real interactions
  through `chrome.debugger` `Input.dispatchMouseEvent`.
- **`chrome.debugger.attach` succeeds only if no other debugger is attached.** DevTools open on the same tab will
  conflict; surface a clear error.
- **MV3 CSP breaks Vite-HMR tricks.** Use WXT's dev server; don't hand-roll `<script src="http://localhost">`.
- **`manifest.icons` with SVG = Chrome rejects load.** Always rasterize (auto-icons).
- **Blocklist-add mid-session must end the session first.** If the user adds a domain to the blocklist while a session
  is active on that domain, fire `session_ended` _before_ resolving any pending actions, to prevent stale completions
  from reaching the server after the blocklist decision.
- **Cross-origin iframes.** CDP scoping is per-target; attaching to the top-level tab does not reach sub-frames. Use
  `Target.attachToTarget` when the action targets an iframe, or document the limitation.
- **Screenshot size.** `Page.captureScreenshot` on full-page easily exceeds 5 MB. Downsize / JPEG-compress before
  sending over WS.
- **Concurrency on the same tab is serialized via `lib/tab-lock.ts`.** Concurrent BUA dispatches against the same
  `tabId` queue in FIFO order on a per-tab promise chain; different tabs stay fully parallel. Closes the previous
  "real input events from two tasks interleave unpredictably" gap — `withTabLock(tabId, fn)` wraps the
  `checkBlocklist → ensureSession → ensureAttached → executeAction → recordAction` block in `action-dispatcher.ts`.
  Tab-less actions (`get_tabs`, `open_tab`) bypass the queue. The lock is per-SW-instance (in-memory map) — across
  distinct Chrome profiles or extension reloads it resets, which is fine because a new SW means no in-flight CDP
  calls. Don't add side channels that touch CDP outside the dispatcher; they'd skip the lock.
- **`chrome.idle.onStateChanged` is system-wide.** It tracks input on the whole machine, not just our tabs. If the user
  is typing in another browser window, idle won't fire — they're "active" from Chrome's POV. The 30-min default catches
  "user walked away from the machine entirely", not "user is doing something else but not BUA." This is the only
  time-based session-end signal in the UX-first model.
- **`session-manager.ts` write lock covers both `activeSessions` and `blocklist`.** Unlike the old allowlist code which
  had an unlocked gap, blocklist mutations share the same `withSessionWriteLock` so concurrent blocklist edits cannot
  lose updates. When adding new storage-backed state to session-manager, reuse the same lock rather than introducing
  a second one.
- **`handleDebuggerDetached` must clear the debugger-controller `attached` set.** Chrome yellow-bar Cancel fires
  `chrome.debugger.onDetach` but does not clear the extension's in-memory `attached: Set<number>`. If the handler ends
  the session but forgets to call `debuggerController.detach(tabId)`, the next action on the same tab will see
  `isAttached()=true` via the stale set, early-return from `attach()`, and all subsequent CDP commands silently fail.
  Always detach on the onDetach path — `detach()` is idempotent so double-calling is safe.
- **`bua-window-manager.openTab` is serialized via `withOpenTabLock`.** Without the lock, two concurrent `open_tab`
  actions both observe a missing window id and each call `chrome.windows.create`, leaving an orphan minimized window
  on the user's machine forever. Do not bypass the lock when adding new window-creation paths.
- **Screenshots default to JPEG q=80 (`debugger-controller.ts`).** PNG full-page captures regularly exceed 5 MB and
  bloat WS messages plus agent context. Vision models accept JPEG fine. If a workflow ever truly needs PNG (e.g. pixel-
  exact UI regression), extend the action schema with a `format` field rather than flipping the default.
- **uid cache is per-tab, in-memory, with three invalidation paths** (`debugger-controller.ts`).
  (1) `Page.frameNavigated` listener — covers full reloads. (2) Eager clear at the top of `navigate()` — covers
  in-flight clicks racing the navigate. (3) `lib/dom-stability.ts`'s `urlChanged` signal returned from
  `settleAfterMutation` — covers SPA route changes (React Router / Next app router / `history.pushState`) that
  don't fire `frameNavigated`. Mutating actions (click / type / hover / press_key / scroll) await stability
  (≤120ms quiet window, 1.5s ceiling) and the cache is dropped if `location.href` changed during the wait. Same-page
  React re-renders that don't change the URL keep uids valid. Agents that still see `element_stale` (e.g. an in-place
  DOM swap that didn't change the URL) must re-`extract`, not retry the same uid.
- **DOM stability wait is best-effort, not a load barrier.** `lib/dom-stability.ts` resolves on a 120 ms quiet window
  (no MutationObserver records for 120 ms) capped at a 1.5 s hard ceiling. It is wired after click / type / hover /
  press_key / scroll — actions whose follow-on extract should see settled state. It is **not** wired after `navigate`
  (the page hasn't even started loading when `Page.navigate` returns; the next `extract` plus the `Page.frameNavigated`
  cache invalidation handle full loads) and not after `evaluate` (agent's own JS, return immediately). Pages with
  persistent background mutations (ticker clocks, polling heartbeats, animated marquees) hit the 1.5 s ceiling every
  time — `timedOut` is advisory, not an error. Failures inside the wait (tab closed, debugger detached) are logged
  and swallowed; the just-completed mutating action stays successful.
  filter to `INTERACTIVE_ROLES` and hard-cap at `EXTRACT_MAX_ELEMENTS = 200`. Beyond the cap, uids are simply not
  assigned — the agent can call `extract(selector)` with a narrower scope to get uids for the deeper list.
- **Anti-webdriver script is injected at attach time via `Page.addScriptToEvaluateOnNewDocument`.** It runs before
  any page script on every document load. Don't try to make it smarter (fake chrome.runtime, hide plugins, …) — every
  fingerprint property added is also a fingerprint surface, and the `isTrusted` CDP events already give us the
  highest-signal authenticity. If a site still blocks, treat it as out-of-scope rather than escalating the arms race.
- **`evaluate` auto-dismisses dialogs only while its own call is in flight** (`evaluateInProgress` set guards the
  `Page.javascriptDialogOpening` listener). Outside `evaluate`, page-origin dialogs are left alone so the user can
  see them — a `confirm("Delete?")` the user triggers should reach the user, not the extension's auto-handler. If
  a non-evaluate action ever triggers a dialog (e.g. `click` on a link firing `beforeunload`), the CDP call will
  stall; surface via `wait_for` timeout or add dialog-scope extension to the action if it becomes a real issue.
- **Obstacle detection is advisory, not authoritative.** The classifier in `lib/obstacle-detect.ts`'s
  `detectObstacle` is a pure function over a five-layer stack (CAPTCHA → denied → password-on-auth →
  aggregated auth signals → none); `high` only fires when CAPTCHA/password-on-auth hits OR ≥ 2 distinct auth
  signal *types* aggregate. False positives are worse than false negatives: a blog page whose footer says
  "login" is not a login wall. When tuning, prefer raising the bar to `high` rather than widening what
  triggers `low` — agents treat `high` as terminal, and spurious terminals cause tasks to abort for no reason.
  AX-tree-based password detection catches custom-component inputs (Material, Radix, Headless UI) that a
  raw `input[type=password]` query would miss.
- **`extract` caps `text` at 50K chars and `markdown` at 30K chars.** Long pages (huge GitHub threads,
  infinite-scroll feeds) can produce multi-MB `innerText`. Truncation happens inside the page-evaluate so the
  unbounded string never crosses the CDP boundary. Truncated payloads end with `…[truncated N chars]` so the
  agent can detect and re-extract a narrower selector. The `elements[]` list is capped at 200 AX-tree nodes
  via `EXTRACT_MAX_ELEMENTS`; dense pages (feeds, spreadsheets) get uid'd up to the cap and the agent should
  re-extract a narrower selector for deeper slices.

## Files touched — quick checklist (BUA bootstrap)

| File                                                                | Action                                                              |
| ------------------------------------------------------------------- | ------------------------------------------------------------------- |
| `apps/bua/wxt.config.ts`                                            | `srcDir: "src"`; permissions; auto-icons                            |
| `apps/bua/src/entrypoints/background.ts`                            | SW composition: session + WS + CDP + BUA window + audit + handler   |
| `apps/bua/src/entrypoints/popup/App.tsx`                            | activity monitor (recent actions stream) + global "Stop all" button |
| `apps/bua/src/entrypoints/options/App.tsx`                          | connection config + domain blocklist + audit log viewer             |
| `apps/bua/src/entrypoints/{floating-ball,command-palette}.content/` | in-page UI (content scripts); ball renders only while agent is working |
| `apps/bua/src/contracts/bridge-service.ts`                          | `BridgeService` interface + `BridgeState` (incl. `hasBuaWindow`)    |
| `apps/bua/src/services/bridge-service-local.ts`                     | background-side impl                                                |
| `apps/bua/src/services/bridge-service-runtime.ts`                   | UI-side proxy over chrome.runtime                                   |
| `apps/bua/src/runtime-protocol.ts`                                  | popup ↔ background message shapes                                   |
| `apps/bua/src/runtime-handler.ts`                                   | background request router + broadcast                               |
| `apps/bua/src/context/bridge-context.tsx`                           | `BridgeProvider` + `useBridgeService`                               |
| `apps/bua/src/hooks/use-*.ts`                                       | `use-bridge-state/config` + `use-blocklist` + `use-session-history` |
| `apps/bua/src/ws-client.ts`                                         | WS client with handshake + reconnect                                |
| `apps/bua/src/debugger-controller.ts`                               | `chrome.debugger` wrapper per CDP action                            |
| `apps/bua/src/lib/obstacle-detect.ts`                               | pure-function page-obstacle classifier (5 stacked layers)           |
| `apps/bua/src/lib/dom-stability.ts`                                 | post-action MutationObserver settle + SPA `urlChanged` detection    |
| `apps/bua/src/lib/tab-lock.ts`                                      | per-tab serial promise chain — used by `action-dispatcher`          |
| `apps/bua/src/session-manager.ts`                                   | per-tab sessions + blocklist + scope check + event bus (no TTL)     |
| `apps/bua/src/session-history.ts`                                   | append-only audit log subscribing to session events                 |
| `apps/bua/src/idle-session-guard.ts`                                | `chrome.idle` revocation on system idle (30m) or screen lock        |
| `apps/bua/src/bua-window-manager.ts`                                | dedicated minimized window for agent-opened tabs                    |
| `apps/bua/src/action-dispatcher.ts`                                 | action → blocklist check → auto-session → CDP dispatcher            |
| `apps/bua/src/bridge-config.ts`                                     | typed `chrome.storage.local` facade                                 |
| `@zapvol/common/src/schemas/browser-bridge.ts`                      | action union + envelope schemas                                     |
| `packages/backend/src/infra/browser-bridge.ts`                      | `BrowserBridge` interface + pool                                    |
| `packages/backend/src/agent/tools/browser.tool.ts`                  | `browser` tool with action dispatcher                               |

**Removed in the UX-first refactor** (no longer in the package):

| File                                                | Reason                                                                                  |
| --------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `apps/bua/src/session-expiry-scheduler.ts`          | TTL concept eliminated; lifecycle is event-driven (tab-close / idle / detach / stop)   |
| `apps/bua/src/hooks/use-allowlist.ts`               | Allowlist replaced by blocklist; hook renamed to `use-blocklist.ts`                    |
