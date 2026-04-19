# Browser Extension Development (BUA)

Chrome MV3 extension at `apps/browser-extension/`. Its role is **Browser Use Agent (BUA)**: the Zapvol agent uses it as
a remote-controlled appendage inside the user's **already-logged-in Chrome**, so it can reach sites whose session
cookies the agent itself does not have (Gmail, internal portals, banks, …).

> **Not just "read the current tab."** The extension executes agent-issued actions (navigate / click / type / screenshot
> / extract) against real, logged-in pages. Treat it as a power tool with explicit consent scoping, not a passive
> connector.

## Scope & Security Model

Remote control of a logged-in browser is a large authority. The design bakes in **three invariants**:

1. **Per-domain allowlist** — the agent can only act on domains the user has explicitly approved via the in-extension
   prompt. Unauthorized requests are rejected by the extension; the agent never touches the domain.
2. **Time-scoped sessions** — every grant has a TTL (default 15 min). After expiry, a new user prompt is required.
3. **User-initiated kill** — the popup surfaces active session state (domain, tab, countdown, action count) and a
   one-click **Stop now** button that immediately detaches the debugger and revokes the session.

Chrome will additionally show its yellow "Zapvol Browser Bridge is debugging this browser" bar whenever
`chrome.debugger` is attached. This is **not removable** and is a feature, not a bug — the user sees agent activity at
all times.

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
apps/browser-extension/
  wxt.config.ts              # srcDir: "src"; manifest permissions; auto-icons config
  tsconfig.json              # extends .wxt/tsconfig.json; strict + erasableSyntaxOnly
  eslint.config.js           # flat config; webextensions globals + react-hooks
  package.json               # workspace: "browser-extension"; scripts: dev / build / zip / compile / lint
  src/
    entrypoints/             # WXT auto-registers each entry in the manifest
      background.ts          #   service worker — session manager + WS client + CDP driver + BUA window + audit
      floating-ball.content/ #   in-page overlay (trust toggle + task launcher + session strip)
      command-palette.content/ #   Cmd/Ctrl-K in-page prompt that fires user_task_trigger
      popup/                 #   toolbar popup (session panel + kill switch + BUA window controls)
      options/               #   settings page (connection + allowlist + session history)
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
      use-allowlist.ts       # list/add/remove domains
      use-session-history.ts # list/clear session audit log for Options page
    action-dispatcher.ts     # BrowserAction → scope check → BUA routing → CDP command → protocol result
    bridge-config.ts         # chrome.storage.local facade for serverUrl + pairingToken
    bua-window-manager.ts    # dedicated minimized/unfocused window for agent-opened tabs
    debugger-controller.ts   # wraps chrome.debugger.attach/detach/sendCommand per CDP action
    runtime-handler.ts       # background chrome.runtime.onMessage → service method; broadcast state
    runtime-protocol.ts      # popup ↔ background message shapes (kind-tagged namespace)
    session-history.ts       # append-only audit log keyed off session-manager's event bus
    session-manager.ts       # allowlist + per-tab sessions + TTL + scope check + SessionEvent bus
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
│                        └─ enforces allowlist + TTL before every action
├── content scripts      one instance per tab, isolated world, DOM access
│                        └─ talks to background via chrome.runtime.sendMessage
├── popup                transient UI, spawned on toolbar click
│                        └─ renders session state + kill switch
└── options page         persistent tab UI, user settings + allowlist management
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
hooks/use-{bridge-state,bridge-config,allowlist}.ts   Component-facing subscribe / get / mutate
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

The main agent does **not** call the `browser` tool directly. Instead, `browser` is the private toolkit of a
built-in subagent (`type: "browser"`), accessed via the standard `task` tool:

- Main agent's prompt surface: `task({ subagent_type: "browser", description, prompt })`
- Main agent's loadout: `browser` is stripped via `INTERNAL_ONLY_TOOLS` in
  `packages/backend/src/agent/subagents/index.ts`
- Subagent definition: `packages/backend/src/agent/subagents/browser-subagent.ts` — `toolKeys: ["browser", "complete"]`
- Subagent runs in an isolated `ZapvolContext` (parent's conversation history NOT inherited), with `browserBridge`
  propagated from the parent so the subagent can actually drive the extension

**Why**: BUA's useful unit is a ReAct loop (extract → reason → click → extract → …, often 10-20 steps). Exposing the
raw tool to the main agent means every one of those steps re-sends the main dialogue context — cost grows with
main-conversation length. Wrapping in a subagent keeps the main context clean: one tool call in, one summary out.

**Tier gating**: a tier's `allowedTools` still contains `"browser"` as the gate — if present, the subagent is
registered; if absent, it's not. The main-agent filter respects the same list (strips the tool key but does not
disable subagent registration).

**Feature flag rollback**: set `ENABLE_BUILTIN_BROWSER_SUBAGENT=false` to restore pre-change behavior (main agent gets
the `browser` tool back, subagent disappears). Emergency use only.

**Prompt split**: `BROWSER_TOOL_PROMPT` in `browser.tool.ts` is role-neutral — it describes actions, selector
authoring, and error codes mechanically. Role-specific orchestration (delivery via `complete`, terminal-error
escalation semantics) lives in the subagent's `instructions` (`BROWSER_SUBAGENT_INSTRUCTIONS` in
`browser-subagent.ts`).

**Cancellation**: `BrowserBridge.request(action, signal?)` accepts an optional `AbortSignal`. The `browser` tool's
`execute` destructures `{ abortSignal }` from the AI SDK's second arg and forwards it; the pool resolves any
aborted pending request with `internal_error "aborted by caller"` and removes the listener. This means agent-run
cancellation doesn't wait out the 30-second pool timeout — in-flight BUA actions clean up within a tick.

## Action Schema (aligned with Browser Use)

The subagent dispatches actions via a **single `browser` tool** whose input is a discriminated-union `action`
parameter. Schemas live in `@zapvol/common/src/schemas/browser-bridge.ts`. Naming mirrors the
[Browser Use](https://github.com/browser-use/browser-use) project to reduce cognitive load for anyone who has used it.

| Action                                   | Purpose                                                                                                                                               | Requires active session on target           |
| ---------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------- |
| `navigate(url, tabId?)`                  | Load URL in the session's tab. With multi-session per domain, pass `tabId` explicitly to disambiguate                                                 | Yes (URL's domain must match allowlist)     |
| `click(selector, tabId?)`                | Real click via CDP `Input.dispatchMouseEvent`                                                                                                         | Yes                                         |
| `type(selector, text, tabId?)`           | Type real keystrokes via CDP                                                                                                                          | Yes                                         |
| `press_key(key, tabId?)`                 | Dispatch a named key                                                                                                                                  | Yes                                         |
| `scroll(direction, amount?, tabId?)`     | Scroll via CDP                                                                                                                                        | Yes                                         |
| `screenshot(fullPage?, tabId?)`          | Capture PNG/JPEG via CDP `Page.captureScreenshot`                                                                                                     | Yes                                         |
| `extract(selector?, tabId?)`             | Return DOM text / accessibility tree slice                                                                                                            | Yes                                         |
| `wait_for(selector, timeoutMs?, tabId?)` | Poll until visible or timeout                                                                                                                         | Yes                                         |
| `get_tabs()`                             | List allowlist-matching tabs                                                                                                                          | No (metadata only)                          |
| `open_tab(url, focus?)`                  | Open a new tab + **auto-create session** on the allowlisted domain. Lands in the BUA window by default; `focus: true` opens in the user's main window | No — only needs the domain in the allowlist |
| `close_tab(tabId)`                       | Close the tab (ends its session)                                                                                                                      | Yes                                         |

**Rules:**

- One tool, one action per call. The agent plans multi-step sequences by calling the tool repeatedly.
- Every call round-trips through `BrowserBridge.request()`. Never add side channels.
- The extension rejects any action whose target domain is outside the current session's scope, with
  `error.code = "scope_violation"`. The agent should treat this as a terminal error on that action, not retry silently.

## Session Model

A **session** = `{ domain, tabId, grantedAt, expiresAt, actionCount, ttlMs }` persisted in `chrome.storage.local`.

### Primary key is `tabId`, not `domain`

The same domain can host **multiple concurrent sessions** — e.g. the user has Gmail open in their main window (session
S1 on tab T1) while the agent runs its own Gmail session in the BUA window (session S2 on tab T2). The two are isolated:
agent actions on T2 never touch T1, and the user's manual browsing of T1 never consumes S2's TTL.

Use the right API for the scope of the operation:

| Scope                          | API                                                                                                                        |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------------- |
| Lookup by tab                  | `getSessionByTab(tabId)`                                                                                                   |
| Lookup by domain (may be many) | `listSessionsForDomain(domain)`                                                                                            |
| End one specific session       | `endSessionByTab(tabId, reason)`                                                                                           |
| End every session on a domain  | `endAllSessionsForDomain(domain, reason)` — only for user-intent "stop everything on this domain" or `removeFromAllowlist` |

UI filters, dispatcher fallback selection, and hooks must key on `tabId`. Dispatcher fallback when `tabId` is omitted:
**prefer a BUA-owned session**, fall back to a single user-owned session, and refuse to guess when multiple user-owned
candidates exist (returns `session_not_found` listing the candidates so the agent can retry with an explicit `tabId`).

### Lifecycle

Sessions are created in two ways:

1. **User-initiated** (popup "Trust current tab"): allowlist + session bound to the user's currently-focused tab. User
   is watching; agent actions will be visible to them.
2. **Agent-initiated** (`open_tab` on an allowlisted domain): extension opens a new tab in the **BUA window** (see next
   section) and auto-creates a session on that tab. User's browser is not disturbed.

Enforced in background before every action: domain match (session's domain == action's domain), tab still exists,
`Date.now() < session.expiresAt`.

Destroyed on: TTL expiry, **Stop now** from popup (per-session, not per-domain), user removing the domain from options,
tab close (`chrome.tabs.onRemoved`), or extension reload.

On destruction: background calls `chrome.debugger.detach(tabId)` (idempotent), WS sends `session_ended`,
`scope_violation` errors flow to any in-flight actions, and if the tab lived in the BUA window its host tab is removed
and the window auto-collapses when empty.

### Audit log

Every `start`/`end` event is appended to `chrome.storage.local` (key `sessionHistory`), capped at 1000 entries, exposed
in the Options page. Subscribers register via `onSessionEvent` — do not put audit concerns into `session-manager.ts`
directly; the event bus keeps layers decoupled.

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
- `open_tab` with `focus: true` → user's focused window with `active: true` — explicit opt-in, use sparingly.
- User-initiated trust (popup) keeps the session on the user's tab; BUA window is not involved.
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
- `event` — extension → server, unsolicited: `session_started`, `session_ended`, `permission_denied`, `tab_closed`

When introducing a **breaking** change: bump `protocolVersion`, keep the previous version working one release, have the
server reject clients below `requiredMinProtocolVersion`.

## Storage

| Purpose                   | API                                       | Notes                                                        |
| ------------------------- | ----------------------------------------- | ------------------------------------------------------------ |
| Server URL, pairing token | `chrome.storage.local` (`bridge_config`)  | Never `sync` — tokens must not replicate                     |
| Allowlist + TTLs          | `chrome.storage.local` (`allowlist`)      | Keyed by domain; drives session gating                       |
| Active sessions           | `chrome.storage.local` (`activeSessions`) | Keyed by tabId; multiple per domain allowed                  |
| BUA window id             | `chrome.storage.local` (`buaWindowId`)    | Survives SW restart; reconciled against `chrome.windows.get` |
| Session audit log         | `chrome.storage.local` (`sessionHistory`) | Append-only, capped at 1000 entries, rendered in Options     |
| Ephemeral state           | `chrome.storage.session`                  | Cleared on browser restart, survives SW restart              |

**Never** use module-scope variables in `background.ts` for post-restart-needed state — the service worker dies.

## Icons

- Toolbar / `manifest.icons`: PNG only in Chrome. Single source at `assets/logo.svg` → **`@wxt-dev/auto-icons`**
  rasterizes to 16/32/48/128. Never commit hand-sized PNGs.
- Popup / options UI: SVG in `public/` → `<img src="/zapvol.svg">`. Works inside extension HTML.

## Build / Package / Distribute

Three stages, do not skip to 3:

| Stage          | Produced by                                     | Distributed via                                         | Auto-update     |
| -------------- | ----------------------------------------------- | ------------------------------------------------------- | --------------- |
| 1. Development | `pnpm dev:ext` → `.output/chrome-mv3/` unpacked | `chrome://extensions` → Load unpacked                   | Manual reload   |
| 2. Internal    | `pnpm --filter browser-extension zip`           | GitHub Release / internal link                          | User reinstalls |
| 3. Public      | Same zip                                        | Chrome Web Store (+$5 reg, privacy policy, review 1–7d) | Store handles   |

BUA extensions with `debugger` permission attract extra scrutiny at Web Store review. Write a clear privacy policy:
"Extension only issues debugger commands on user-explicit, per-domain, time-scoped sessions. No background telemetry of
page content."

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
7. **Test** — exercise against a real site in dev mode; verify scope rejection on an out-of-scope domain and the
   multi-session disambiguation path (same domain on a user tab + BUA tab)

## Adding a New Entrypoint

1. Create `src/entrypoints/{name}/index.html` (+ `main.tsx`, `App.tsx`) or `src/entrypoints/{name}.ts` for scripts
2. WXT auto-detects — no manifest edit needed
3. If it's a content script with custom matches: `defineContentScript({ matches, runAt, main })`
4. If it needs extra permissions: add to `wxt.config.ts → manifest.permissions` (keep minimal — the BUA manifest is
   already broad)
5. For UI entrypoints, wrap `main.tsx` in `<BridgeProvider service={createRuntimeBridgeService()}>` so any hook inside
   the app can reach the background service
6. Run `pnpm --filter browser-extension compile` to typecheck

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
- **Allowlist drift.** If the user removes a domain mid-session, fire `session_ended` _before_ resolving any pending
  actions, to prevent stale completions.
- **Cross-origin iframes.** CDP scoping is per-target; attaching to the top-level tab does not reach sub-frames. Use
  `Target.attachToTarget` when the action targets an iframe, or document the limitation.
- **Screenshot size.** `Page.captureScreenshot` on full-page easily exceeds 5 MB. Downsize / JPEG-compress before
  sending over WS.
- **Concurrency on the same tab is undefined.** The pool supports N in-flight requests per user, but the extension
  dispatches them through shared CDP calls against the same DOM — real input events from two tasks interleave
  unpredictably. Within a single agent run this is automatic (the agent loop awaits each tool call). Across concurrent
  runs for the same user: keep them on **distinct tabs** (same-domain-different-tab is fine, since sessions are keyed by
  tabId and isolated). Future versions may add a session-level token to enforce this; for now it's documented, not
  enforced.

## Files touched — quick checklist (BUA bootstrap)

| File                                                                              | Action                                                              |
| --------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| `apps/browser-extension/wxt.config.ts`                                            | `srcDir: "src"`; permissions; auto-icons                            |
| `apps/browser-extension/src/entrypoints/background.ts`                            | SW composition: session + WS + CDP + BUA window + audit + handler   |
| `apps/browser-extension/src/entrypoints/popup/App.tsx`                            | session panel (state + countdown + kill + BUA show/hide)            |
| `apps/browser-extension/src/entrypoints/options/App.tsx`                          | allowlist + session defaults + connection + session history         |
| `apps/browser-extension/src/entrypoints/{floating-ball,command-palette}.content/` | in-page UI (content scripts)                                        |
| `apps/browser-extension/src/contracts/bridge-service.ts`                          | `BridgeService` interface + `BridgeState` (incl. `hasBuaWindow`)    |
| `apps/browser-extension/src/services/bridge-service-local.ts`                     | background-side impl                                                |
| `apps/browser-extension/src/services/bridge-service-runtime.ts`                   | UI-side proxy over chrome.runtime                                   |
| `apps/browser-extension/src/runtime-protocol.ts`                                  | popup ↔ background message shapes                                   |
| `apps/browser-extension/src/runtime-handler.ts`                                   | background request router + broadcast                               |
| `apps/browser-extension/src/context/bridge-context.tsx`                           | `BridgeProvider` + `useBridgeService`                               |
| `apps/browser-extension/src/hooks/use-*.ts`                                       | `use-bridge-state/config` + `use-allowlist` + `use-session-history` |
| `apps/browser-extension/src/ws-client.ts`                                         | WS client with handshake + reconnect                                |
| `apps/browser-extension/src/debugger-controller.ts`                               | `chrome.debugger` wrapper per CDP action                            |
| `apps/browser-extension/src/session-manager.ts`                                   | allowlist + per-tab sessions + TTL + event bus                      |
| `apps/browser-extension/src/session-history.ts`                                   | append-only audit log subscribing to session events                 |
| `apps/browser-extension/src/bua-window-manager.ts`                                | dedicated minimized window for agent-opened tabs                    |
| `apps/browser-extension/src/action-dispatcher.ts`                                 | action → scope → BUA routing → CDP dispatcher                       |
| `apps/browser-extension/src/bridge-config.ts`                                     | typed `chrome.storage.local` facade                                 |
| `@zapvol/common/src/schemas/browser-bridge.ts`                                    | action union + envelope schemas                                     |
| `packages/backend/src/infra/browser-bridge.ts`                                    | `BrowserBridge` interface + pool                                    |
| `packages/backend/src/agent/tools/browser.tool.ts`                                | `browser` tool with action dispatcher                               |
