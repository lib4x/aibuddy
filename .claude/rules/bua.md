# Browser Extension Development (BUA)

Chrome MV3 extension at `apps/bua/`. Role: **Browser Use Agent (BUA)** — the Aibuddy agent uses it as a remote-controlled
appendage inside the employee's **already-logged-in Chrome**, to **read information from** sites whose session cookies
the agent itself does not have (Gmail, internal portals, company SaaS).

> **Internal tool, UX-first.** Deployed to employees, not public users. Silent zero-friction execution by design — no
> per-domain consent prompts, no TTL countdown, no approval gates. Safety comes from **audit trail + one-click global
> stop + clean lifecycle cleanup**, not gatekeeping UI.

## Core capability & scope — read, not do

**BUA does exactly one thing: retrieve valuable information from authenticated web pages.** Its job is to get through
the login wall and return the data behind it — complete and structured. It is a **reader, not an actor**. This is the
single capability to get right now; everything else is deliberately deferred.

**The boundary — one test:** does the action serve *retrieving information*, or does it *change the world*?

| In scope (serves reading)                            | Out of scope (changes the world — deferred)              |
| ---------------------------------------------------- | -------------------------------------------------------- |
| `navigate` to the target page                        | Submitting forms with side effects (send / post / order) |
| Search, set filters, pick dropdowns / date ranges    | Delete, archive, edit, approve                           |
| Paginate, scroll to lazy-load                        | Multi-step "do this errand for me" workflows             |
| `extract` / `collect` structured data                | Any action that acts *on the user's behalf*              |

**Key clarification:** filtering / searching / paginating are *in scope* even though they mechanically use `click` /
`type` — they only narrow *what you see this time*, they don't change server-side truth. The test is **intent**, not
read-verb-vs-write-verb.

**Behavior contract:** when a task requires a world-changing action (send an email, place an order), the browser
subagent **stops and escalates via `complete`** ("this is beyond information retrieval; needs a human") — it does NOT
attempt the action.

**Why this narrowing also simplifies safety:** a read-only-ish agent on authenticated pages has a far smaller risk
surface than one that can send / delete / buy. It is exactly why the UX-first posture below (no consent UI; audit + kill
+ blocklist) stays defensible — reading with an audit trail is accountable; silently *acting* would not be. Keep BUA in
the read lane and the safety model needs no change.

**Do not invest in write / "do things" workflows** (form-submit macros, checkout flows, multi-step errands). If asked,
push back — that is a different product, not this one's next feature. The `click` / `type` / `scroll` actions stay
because filter / paginate need them, but the mission is retrieval.

## UX posture — what's here and what isn't

**Three invariants:**

1. **Full audit trail** — every session start/end appended to `sessionHistory` (cap 1000, surfaced in Options); end
   entries carry `reason`, `durationMs`, `actionCount`. Lifecycle WS `event` messages (`session_started`,
   `session_ended`, `domain_blocked`, `tab_closed`, `global_stop`) flow to the server. Backend's `task_milestone` stream
   records per-action outcomes. Accountability is post-hoc.
2. **User-initiated global kill** — popup's single red "Stop all" button detaches every debugger + ends every session.
   Always one click away.
3. **Clean lifecycle** — sessions end on tab close, system idle (30 min), screen lock, debugger yellow-bar Cancel, or SW
   unload. No TTL; agent runs until done or user intervenes.

**Chrome yellow bar** ("...is debugging this browser") appears whenever `chrome.debugger` is attached. **Not removable
from extension code** — it is Chrome's non-negotiable safety signal. Document in onboarding; never try to hide it.

**Deliberately absent:**

- No per-domain allowlist UI (any domain is implicitly allowed).
- No Approve/Trust buttons. Popup is an activity monitor, not an authorization center.
- No TTL countdown. Idle and lock still clean up.
- No "Trust this site" floating-ball prompt. Floating ball renders only while agent is actively working on the tab.

**Defenses remaining:** Chrome yellow bar • domain blocklist (explicit deny; empty by default; enforced before every
action) • global kill • audit log • `externally_connectable` + apex-domain validation on pairing • anti-webdriver script
injection.

**Do not add consent-layer UI back.** If asked for "just a small approval dialog", push back — that's the design choice
this document exists to prevent.

## Runtime Model — Different From Web / Desktop

| Concern           | Web / Desktop             | BUA                                                                                                                             |
| ----------------- | ------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Execution context | Single process / Electron | Service worker (background) + isolated-world content scripts                                                                    |
| Lifecycle         | Persistent                | Background terminates on idle; content scripts die on navigation                                                                |
| Action mechanism  | Direct code               | **`chrome.debugger` + CDP** for real input (`Input.dispatchMouseEvent`, `Input.dispatchKeyEvent`); content script is DOM reader |
| Storage           | PostgreSQL / SQLite       | `chrome.storage.local` / `.session` only                                                                                        |
| Networking        | `fetch()` anywhere        | Only background owns WebSockets; content scripts relay via `sendMessage`                                                        |
| CSP               | Looser                    | Strict — no remote `<script>`, no `eval`, no inline event handlers                                                              |
| Dependencies      | Workspace packages freely | Only `@aibuddy/common`; no Node built-ins                                                                                        |

## Package Layout

All source under `src/` (WXT `srcDir: "src"`).

```
apps/bua/
  wxt.config.ts              # srcDir "src"; manifest permissions; auto-icons
  tsconfig.json              # extends .wxt/tsconfig.json; strict + erasableSyntaxOnly
  package.json               # "@aibuddy/bua"
  src/
    entrypoints/             # WXT auto-registers each entry in the manifest
      background.ts          #   SW: session + WS + CDP + BUA window + audit + handler
      floating-ball.content/ #   in-page overlay, renders only while agent working
      command-palette.content/ #   Cmd/Ctrl-K prompt → user_task_trigger
      popup/                 #   activity monitor + global kill + BUA window controls
      options/               #   connection + blocklist + audit log viewer
      sidepanel/             #   live task progress
    contracts/bridge-service.ts          # BridgeService interface + BridgeState (SSOT)
    services/bridge-service-local.ts     # background-side impl
    services/bridge-service-runtime.ts   # UI-side proxy over chrome.runtime
    context/bridge-context.tsx           # BridgeProvider + useBridgeService()
    hooks/use-bridge-state.ts            # live state snapshot
    hooks/use-bridge-config.ts           # read/save/clear config
    hooks/use-blocklist.ts               # list/add/remove domains
    hooks/use-session-history.ts         # list/clear audit log
    action-dispatcher.ts                 # action → scope check → BUA routing → CDP → result
    bridge-config.ts                     # chrome.storage.local facade
    bua-window-manager.ts                # dedicated minimized window for agent-opened tabs
    debugger-controller.ts               # chrome.debugger wrapper per CDP action
    lib/obstacle-detect.ts               # 5-layer page-obstacle classifier
    lib/dom-stability.ts                 # post-action MutationObserver settle + SPA urlChanged
    lib/tab-lock.ts                      # per-tab serial promise chain
    idle-session-guard.ts                # chrome.idle revocation (idle 30m / lock)
    runtime-handler.ts                   # chrome.runtime.onMessage → service; broadcast state
    runtime-protocol.ts                  # popup ↔ background message shapes
    session-history.ts                   # audit log via session event bus
    session-manager.ts                   # per-tab sessions + blocklist + event bus (no TTL)
    ws-client.ts                         # connect + handshake + exponential reconnect
    public/aibuddy.svg                    # UI logo
    assets/logo.svg                      # single source → auto-icons rasterizes
    globals.css                          # @import "tailwindcss"
```

## Process Topology

- **background.ts** — SW singleton. Sole WS owner, attaches/detaches `chrome.debugger` per session, enforces blocklist
  - writes audit log before every action. Authoritative for all state.
- **content scripts** — one per tab, isolated world. Thin DOM readers; relay to background via `sendMessage`.
- **popup** — transient UI, activity stream + global kill.
- **options** — persistent settings tab (connection + blocklist + audit log).

Popup/options are presentational; they subscribe to background state via the `BridgeService` contract.

## UI Layering (mirrors `.claude/rules/client.md`)

Popup and options **must not** call `chrome.runtime.*` or `chrome.storage.*` directly. The 5-layer pattern:

```
contracts/bridge-service.ts                       Interface + state shape (SSOT)
  ↓  services/bridge-service-{local,runtime}.ts   Background direct impl / UI proxy over runtime
  ↓  context/bridge-context.tsx                   BridgeProvider + useBridgeService() injection
  ↓  hooks/use-{...}.ts                           Component-facing subscribe / get / mutate
  ↓  entrypoints/{popup,options}/App.tsx          Consume hooks only
```

- UI components never import `chrome.*` / `browser.*`; always via a hook.
- Contract is SSOT; both impls satisfy it via TypeScript `implements`.
- `runtime-handler.ts` bridges the runtime protocol to the local service (symmetric with `apps/server/src/routes/`).
- New capability: extend contract → implement both sides → add hook. No one-off `sendMessage` in components.

## How agents reach BUA — built-in subagent wrapper

Main agent does **not** call the `browser` tool directly. `browser` is the private toolkit of a built-in subagent
(`type: "browser"`), accessed via the standard `task` tool.

- Surface: `task({ subagent_type: "browser", description, prompt })`
- Main-agent loadout: `browser` stripped via `INTERNAL_ONLY_TOOLS` in `packages/core/src/agent/subagents/index.ts`
- Subagent def: `packages/core/src/agent/subagents/browser-subagent.ts` — `toolKeys: ["browser", "complete"]`
- Runs in isolated `AibuddyContext` (parent history NOT inherited); `browserBridge` propagated from parent

**Why**: BUA's useful unit is a ReAct loop (extract → reason → click → extract, often 10–20 steps). Exposing the raw
tool to main agent re-sends dialogue context every step. Subagent = one call in, one summary out.

**Tier gating**: tier's `allowedTools` must contain `"browser"` — gate for both main-agent tool and subagent
registration. **Rollback**: `ENABLE_BUILTIN_BROWSER_SUBAGENT=false` restores main-agent direct access (emergency only).

**Prompt split**: `BROWSER_TOOL_PROMPT` (in `browser.tool.ts`) is role-neutral — actions, selector authoring, error
codes. `BROWSER_SUBAGENT_INSTRUCTIONS` (in `browser-subagent.ts`) is role-specific — delivery via `complete`, terminal-
error escalation. Do NOT duplicate across the two.

**Cancellation**: `BrowserBridge.request(action, signal?)` accepts `AbortSignal`. The `browser` tool destructures
`{ abortSignal }` from AI SDK's second arg and forwards it; aborted pending requests resolve with
`internal_error "aborted by caller"`. Cancellation is immediate — no 30 s pool timeout wait.

## Action Schema

Single `browser` tool; input is discriminated-union `action`. Schemas in `@aibuddy/common/src/schemas/browser-bridge.ts`.
Naming mirrors [Browser Use](https://github.com/browser-use/browser-use).

| Action                                          | Purpose                                                                                            |
| ----------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `navigate(url, tabId?)`                         | Load URL. Pass `tabId` explicitly when multiple sessions exist on same domain                      |
| `click({selector\|uid}, tabId?)`                | Real click via CDP `Input.dispatchMouseEvent`. **Prefer `uid`**; selector is fallback              |
| `type({selector\|uid}, text, tabId?)`           | Real keystrokes via `Input.insertText`                                                             |
| `hover({selector\|uid}, tabId?)`                | Mouse-move via CDP to expose dropdowns/tooltips                                                    |
| `evaluate(expression, tabId?)`                  | Run JS; arrow-IIFE wrapped — use `return`. Auto-dismisses dialogs during call                      |
| `press_key(key, tabId?)`                        | Dispatch named key                                                                                 |
| `scroll(direction, amount?, tabId?)`            | Scroll via CDP                                                                                     |
| `screenshot(fullPage?, tabId?)`                 | `Page.captureScreenshot`                                                                           |
| `extract(selector?, tabId?)`                    | Returns `{ text, markdown, elements, obstacle? }` — markdown + AX-tree uid'd elements + verdict    |
| `collect({ itemSelector, fields, nextSelector?, maxPages?, maxItems? }, tabId?)` | Paginated structured list extraction — the retrieval flagship. Projects each `itemSelector` match × `fields` into compact rows; paginates via `nextSelector` until gone / capped. Returns `{ pages, items, truncated, stoppedReason, obstacle?, fieldMissRate? }`. Stops with `stoppedReason: "obstacle"` on a mid-collect login wall |
| `wait_for({selector\|uid}, timeoutMs?, tabId?)` | Poll until visible or timeout                                                                      |
| `get_tabs()`                                    | List tabs (metadata only, blocklist-filtered)                                                      |
| `open_tab(url, focus?)`                         | Open tab + auto-create session. Lands in BUA window by default; `focus: true` → user's main window |
| `close_tab(tabId)`                              | Close tab (ends its session)                                                                       |

**Rules:**

- One tool, one action per call; agent plans sequences by repeated calls.
- Every call round-trips through `BrowserBridge.request()`. Never add side channels.
- Sessions auto-create on first action. No grant/approval step.
- Blocklist match → `error.code = "domain_blocked"` — **terminal error**, do not retry on another tab.
- `session_not_found` fires when `tabId` is closed/missing, or multi-session disambiguation is ambiguous — retry with
  explicit `tabId`.

### uid vs selector — default loop

`extract` returns `elements: { uid, role, name?, value? }[]` from Chrome's AX tree. uids are `e0`/`e1`/… — short cache
keys into per-tab element map, repopulated every `extract`, invalidated on `Page.frameNavigated`.

1. `extract` → read `markdown`, scan `elements` for the right uid.
2. `click({ uid: "e3" })` / `type({ uid: "e5", text: "…" })`.
3. After DOM-mutating click, re-`extract` before next targeted interaction.

Use `selector` only when target isn't in `elements` (non-interactive anchor, custom role) or the page has no useful AX
tree. uids survive class-name churn and are 2–3 chars vs. a selector string.

Stale uid after navigation → `error.code = "element_stale"`. Agent must `extract` again — do not retry same uid.

## Session Model

Session = `{ tabId, domain, startedAt, lastActionAt, actionCount }` in `chrome.storage.local`. Bookkeeping for debugger
attach lifecycle + audit, **not consent tokens**. No `expiresAt`, no `ttlMs`.

### Primary key is `tabId`, not `domain`

Same domain can host **multiple concurrent sessions** (e.g. user's Gmail in main window + agent's Gmail in BUA window).
The two are isolated.

| Scope                          | API                                                                             |
| ------------------------------ | ------------------------------------------------------------------------------- |
| Lookup by tab                  | `getSessionByTab(tabId)`                                                        |
| Lookup by domain (may be many) | `listSessionsForDomain(domain)`                                                 |
| End one specific session       | `endSessionByTab(tabId, reason)`                                                |
| End every session on a domain  | `endAllSessionsForDomain(domain, reason)` — blocklist-add / global-kill fan-out |
| End every session everywhere   | `endAllSessions(reason)` — popup "Stop all"                                     |

UI filters, dispatcher fallback, hooks must key on `tabId`. Dispatcher fallback when `tabId` omitted: **prefer
BUA-owned**, fall back to single user-owned, **refuse to guess** when multiple user-owned candidates exist (returns
`session_not_found` listing candidates so agent can retry explicitly).

### Lifecycle

Sessions auto-create on first action:

1. Agent sends action for `tabId=T` on `domain=D`.
2. Dispatcher checks blocklist. Match → reject `domain_blocked`; no session created.
3. No existing session for `T` → `startSession(T, D)` + attach `chrome.debugger` + audit `start` entry.
4. Action executes; `lastActionAt` + `actionCount` updated.
5. Subsequent actions reuse session until end condition fires.

**No approval step.** Old `approveCurrentTab` / "Trust current tab" paths are removed.

Sessions end on:

- **Tab close** (`chrome.tabs.onRemoved`) → `reason: "tab_closed"`
- **System idle 30 min** / **screen lock** (via `chrome.idle` in `idle-session-guard.ts`) — revokes all sessions;
  reasons kept distinct (`"system_idle"` = inferred absence, `"screen_locked"` = explicit)
- **Debugger yellow-bar Cancel** → `chrome.debugger.onDetach` → end with `"user_stopped"`. Handler **must clear**
  `debuggerController` `attached` set too.
- **Popup "Stop all"** → `endAllSessions` + detach every debugger
- **Blocklist addition** → `endAllSessionsForDomain` for that domain
- **Extension reload / SW unload** — transient; reconcile on SW wake via `reconcileSessions()`

On destruction: `chrome.debugger.detach(tabId)` (idempotent) + WS `session_ended` + in-flight actions receive
`session_not_found`; BUA-window tab removed and window auto-collapses if empty. All termination paths converge on
`handleSessionExpired` / `handleTabClosed` in `background.ts` for consistent audit + WS shape.

**No `chrome.alarms` for expiry.** `session-expiry-scheduler.ts` is deleted. Only time-based signal is `chrome.idle`'s
30-min threshold.

### Audit log

Appended to `sessionHistory` in `chrome.storage.local`, cap 1000, rendered in Options. End entries carry `reason`,
`durationMs`, `actionCount`. Per-action dispatches are NOT separately logged locally — `actionCount` + server's
`task_milestone` stream provide per-action traceability. Subscribers use `onSessionEvent` — do not put audit concerns
into `session-manager.ts` directly. **Primary local accountability mechanism**; never disable or feature-flag off.
Lifecycle WS events forwarded to server by a single `onSessionEvent` subscriber in `background.ts`.

## BUA Window

Dedicated Chrome window for agent-initiated browsing, so agent can act on logged-in pages without disrupting user's main
browser.

**Invariants:**

- **Hidden by default** — created `{ focused: false, state: "minimized" }`. User opts in via popup's **Show** button.
- **Lazy creation** — only on first agent-initiated `open_tab`.
- **Auto-collapse** — last BUA-owned tab closes → `closeIfEmpty()` removes window.
- **Window id persisted** in `chrome.storage.local` (`buaWindowId`); `chrome.windows.onRemoved` clears it on manual
  user-close.

**Routing:**

- Agent `open_tab` → `buaWindow.openTab(url)` → BUA window, `active: false`, auto-session.
- `open_tab` with `focus: true` → user's focused window, `active: true`. Opt-in; use only when user asked to see it.
- User-initiated task via command-palette → stays on user's current tab; BUA window not involved.
- **Never** `chrome.tabs.create({ active: true })` from an agent path — always go through `buaWindow.openTab()`.

## Communication Protocol

Schemas in `@aibuddy/common/src/schemas/browser-bridge.ts`. Every message carries `protocolVersion: number`. Correlation
via `id: string` on request/response pairs.

Kinds:

- `hello` — extension → server handshake (`protocolVersion`, `clientVersion`, `capabilities`)
- `ack` / `reject` — server → extension (`reject` carries `requiredMinProtocolVersion` + error)
- `request` — server → extension, `{ id, action }`
- `response` — extension → server, `{ id, result | error }`
- `event` — extension → server, unsolicited: `session_started`, `session_ended`, `domain_blocked`, `tab_closed`,
  `action_dispatched`, `global_stop`

Breaking change → bump `protocolVersion`, keep previous working one release, server rejects <
`requiredMinProtocolVersion`.

### Pairing security

Web app pairs via `chrome.runtime.sendMessage({ kind: "pair", token, serverUrl })` (gated by
`externally_connectable.matches`). Two layers:

1. **Sender origin** — Chrome verifies whitelisted origin (localhost dev or `app.aibuddy.day`).
2. **Apex-domain match** — `isPairServerUrlAllowed` in `background.ts` requires `serverUrl` hostname share apex with
   `sender.origin` (or both local). Prevents XSS-on-trusted-origin from smuggling attacker WS endpoint.

New prod domain → update both `EXTERNALLY_CONNECTABLE_MATCHES` and the apex-policy helper.

## Storage

| Purpose                   | API                                       | Notes                                                                                              |
| ------------------------- | ----------------------------------------- | -------------------------------------------------------------------------------------------------- |
| Server URL, pairing token | `chrome.storage.local` (`bridge_config`)  | Never `sync` — tokens must not replicate                                                           |
| Domain blocklist          | `chrome.storage.local` (`blocklist`)      | Empty by default; enforced before every action; add → `endAllSessionsForDomain`                    |
| Active sessions           | `chrome.storage.local` (`activeSessions`) | Keyed by `tabId`; multiple per domain allowed; writes serialized via in-memory lock; no TTL fields |
| BUA window id             | `chrome.storage.local` (`buaWindowId`)    | Survives SW restart; reconciled against `chrome.windows.get`                                       |
| Session audit log         | `chrome.storage.local` (`sessionHistory`) | Append-only, cap 1000, rendered in Options                                                         |
| Ephemeral state           | `chrome.storage.session`                  | Cleared on browser restart; survives SW restart                                                    |

**Never** use module-scope variables in `background.ts` for post-restart-needed state — SW dies. **Never** re-add TTL /
expiry alarm storage — lifecycle is event-driven.

## Icons

- Toolbar / `manifest.icons`: PNG only. Single source `assets/logo.svg` → **`@wxt-dev/auto-icons`** rasterizes
  16/32/48/128. Never commit hand-sized PNGs.
- Popup / options UI: SVG in `public/` → `<img src="/aibuddy.svg">`.

## Build / Package / Distribute

| Stage          | Produced by                                     | Distributed via                                | Auto-update     |
| -------------- | ----------------------------------------------- | ---------------------------------------------- | --------------- |
| 1. Development | `pnpm dev:ext` → `.output/chrome-mv3/` unpacked | `chrome://extensions` → Load unpacked          | Manual reload   |
| 2. Internal    | `pnpm --filter @aibuddy/bua zip`                 | GitHub Release / internal link                 | User reinstalls |
| 3. Public      | Same zip                                        | Chrome Web Store (review 1–7d, privacy policy) | Store handles   |

**BUA is internal-only — target Stage 2.** Stage 3 would fail Web Store review (`<all_urls>` + `debugger` + silent
execution). A public variant would require adding the consent UI back — that's a separate product, not a reconfig.

## Adding a New Action

1. **Schema** — extend action union + error codes in `@aibuddy/common/src/schemas/browser-bridge.ts`.
2. **Extension handler** — `src/debugger-controller.ts` via CDP (or content-script message for DOM-only); validate
   params.
3. **Dispatcher** — add `case` to `src/action-dispatcher.ts`'s `executeAction` switch. If tab selection semantics
   differ, extend `resolveTabAndDomain` / `pickPreferredSession`.
4. **Backend tool** — wire into `browser` tool dispatcher in `packages/core/src/agent/tools/browser.tool.ts`; add
   prompt description. If action creates/ends sessions, call `notifySessionStarted` / `notifySessionEnded`.
5. **Version** — breaking change → bump `BROWSER_BRIDGE_PROTOCOL_VERSION` + server-side `requiredMinProtocolVersion`.
6. **Test** — real site in dev mode; verify `domain_blocked` on a blocked domain + multi-session disambiguation returns
   `session_not_found` when ambiguous.

## Adding a New Entrypoint

1. Create `src/entrypoints/{name}/index.html` (+ `main.tsx`, `App.tsx`) or `src/entrypoints/{name}.ts`.
2. WXT auto-detects — no manifest edit.
3. Content script with custom matches: `defineContentScript({ matches, runAt, main })`.
4. Extra permissions → `wxt.config.ts → manifest.permissions` (keep minimal).
5. UI entrypoints: wrap `main.tsx` in `<BridgeProvider service={createRuntimeBridgeService()}>`.
6. `pnpm --filter @aibuddy/bua compile` to typecheck.

## Adding a New UI Capability

1. **Contract** — extend `src/contracts/bridge-service.ts`.
2. **Local + Runtime services** — implement in `bridge-service-local.ts` and add proxy in `bridge-service-runtime.ts`.
3. **Protocol** — new variant in `src/runtime-protocol.ts`; matching `case` in `runtime-handler.ts`.
4. **Hook** — `src/hooks/use-xxx.ts` calling the contract method.
5. **UI** — consume the hook. **Never** `sendMessage` directly.

## Coding Conventions (inherit from project)

- Factory functions over classes (`createWsClient()`, `createDebuggerController()`)
- Functional React + hooks only
- kebab-case filenames
- Strict TS + `erasableSyntaxOnly` — no enums / namespaces / parameter properties
- Tailwind 4 only — no inline styles, no CSS modules
- Lucide icons, but import individually (popup bundle size)
- **No** `@aibuddy/app/i18n` import; use local `src/strings.ts` or `chrome.i18n`

## Common Pitfalls

- **SW terminated → debugger auto-detaches** but session state is lost. Always reconcile from `chrome.storage.local` on
  wake.
- **Content-script fake clicks fail `isTrusted`.** Route real interactions through CDP `Input.dispatchMouseEvent`.
- **`chrome.debugger.attach` fails if DevTools open on same tab** — surface a clear error.
- **MV3 CSP breaks Vite-HMR tricks.** Use WXT's dev server.
- **`manifest.icons` with SVG = Chrome rejects.** Always rasterize via auto-icons.
- **Blocklist-add mid-session must end session first** — fire `session_ended` _before_ resolving pending actions, or
  stale completions reach the server after the deny decision.
- **Cross-origin iframes.** CDP scope is per-target; top-level attach does not reach sub-frames. Use
  `Target.attachToTarget` or document the limit.
- **Screenshot size** — full-page PNG easily > 5 MB. Default to JPEG q=80 in `debugger-controller.ts`; extend action
  schema with `format` field if a workflow truly needs PNG.
- **Same-tab concurrency serialized via `lib/tab-lock.ts`.** `withTabLock(tabId, fn)` wraps
  `checkBlocklist → ensureSession → ensureAttached → executeAction → recordAction` in `action-dispatcher.ts`. Tab-less
  actions (`get_tabs`, `open_tab`) bypass. Per-SW-instance in-memory; resets on reload (safe — no in-flight CDP calls).
  Don't add side channels that touch CDP outside the dispatcher.
- **`chrome.idle.onStateChanged` is system-wide**, not per-tab. Typing in another browser window = user stays "active".
  30-min default catches "user left the machine", not "user busy elsewhere". Only time-based session-end in UX-first
  model.
- **`session-manager.ts` write lock covers both `activeSessions` and `blocklist`** via `withSessionWriteLock`.
  Concurrent blocklist edits don't lose updates. Reuse the same lock for new storage-backed state — don't introduce a
  second one.
- **`handleDebuggerDetached` must clear `debuggerController.attached` set.** Yellow-bar Cancel fires `onDetach` but
  doesn't clear the in-memory set. Without `debuggerController.detach(tabId)`, next action sees `isAttached()=true`,
  early-returns from `attach()`, and all CDP commands silently fail. `detach()` is idempotent — double-calling is safe.
- **`bua-window-manager.openTab` serialized via `withOpenTabLock`.** Without the lock, concurrent `open_tab` actions
  each see missing window id and each call `chrome.windows.create` — orphan minimized windows forever.
- **uid cache invalidation — three paths** (in `debugger-controller.ts`): (1) `Page.frameNavigated` listener (full
  reload); (2) eager clear at top of `navigate()` (in-flight clicks racing navigate); (3) `urlChanged` signal from
  `lib/dom-stability.ts`'s `settleAfterMutation` (SPA route changes via `history.pushState` that don't fire
  `frameNavigated`). Mutating actions (click / type / hover / press_key / scroll) await stability; cache dropped if
  `location.href` changed during wait. Same-page re-renders keep uids valid. If agent still sees `element_stale` (in-
  place DOM swap without URL change), re-`extract` — don't retry same uid.
- **DOM stability wait is best-effort, not a load barrier.** 120 ms quiet MutationObserver window capped at 1.5 s. Wired
  after click / type / hover / press_key / scroll; **not** after `navigate` (page hasn't started loading when
  `Page.navigate` returns — next `extract` + `frameNavigated` handle loads) and not after `evaluate`. Pages with
  persistent mutations (tickers, heartbeats) hit ceiling every time — `timedOut` is advisory. Failures inside the wait
  (tab closed, debugger detached) are swallowed; the completed action stays successful.
- **Anti-webdriver script** injected at attach via `Page.addScriptToEvaluateOnNewDocument`; runs before any page script
  on every document load. Don't expand it — every added property is also a fingerprint surface, and `isTrusted` CDP
  events already provide highest-signal authenticity. If a site still blocks, treat as out-of-scope.
- **`evaluate` auto-dismisses dialogs only while its own call is in flight** (`evaluateInProgress` set guards
  `Page.javascriptDialogOpening`). Outside `evaluate`, page-origin dialogs reach the user — a user-triggered
  `confirm("Delete?")` should not be auto-handled. If a non-evaluate action ever triggers a dialog (`click` on a link
  firing `beforeunload`), the CDP call stalls; use `wait_for` timeout or extend dialog scope.
- **Obstacle detection is advisory.** `lib/obstacle-detect.ts`'s `detectObstacle` — pure function over 5 layers (CAPTCHA
  → denied → password-on-auth → aggregated auth signals → none); `high` only fires on CAPTCHA / password-on-auth or ≥ 2
  distinct auth signal types. False positives worse than false negatives (a blog footer saying "login" isn't a login
  wall). When tuning, raise the bar to `high` rather than widen `low` — agents treat `high` as terminal. AX-tree
  password detection catches custom-component inputs (Material, Radix, Headless UI) that `input[type=password]` misses.
- **`extract` caps — `text` 50K chars, `markdown` 30K chars, `elements[]` 200 AX-tree nodes (`EXTRACT_MAX_ELEMENTS`).**
  Truncation happens inside page-evaluate so unbounded string never crosses CDP boundary. Truncated payloads end with
  `…[truncated N chars]` so agent can detect and re-extract narrower. Dense pages (feeds, spreadsheets) get uid'd up to
  the cap; agent re-extracts narrower selector for deeper slices. `elements[]` filter is `INTERACTIVE_ROLES`.
