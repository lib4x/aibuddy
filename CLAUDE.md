# CLAUDE.md — Aibuddy Project Guide

## Project Overview

Aibuddy is a multi-platform AI agent application (Web + Desktop) built as a pnpm monorepo with Turborepo. Core principle:
**maximum code reuse across platforms** — shared UI, hooks, contracts, and API client in packages. Only storage differs
between platforms (PostgreSQL on server, SQLite on desktop).

## Core Requirement (applies to EVERYTHING)

Above every rule below, all code must be **simple, clearly structured, ready for future development, and reasonably
abstracted**. This is the most basic and core requirement of the project — the standard every change is measured against
first, before any specific convention.

- **Simple** — least code that solves the problem; no speculative machinery, no cleverness that obscures intent.
- **Clearly structured** — obvious where each thing lives and why; a reader predicts the shape before opening the file.
- **Ready for future development** — extension points where change is likely, not everywhere; adding the next case is a
  small, local edit, not a rewrite.
- **Reasonably abstracted** — abstract where it earns its keep (≥2 real callers, a genuine seam); never DRY-for-its-own-
  sake, never an indirection layer with one implementation. Right altitude, not maximum abstraction. ("Indirection
  layer" here means a **runtime** delegating hop — an authored type contract like a `core` service interface adds no
  runtime hop and is exempt; its purpose is an explicit stable surface, not swapping implementations.)

When a specific rule and this requirement seem to conflict, surface the tension rather than silently over-engineering.

## Tech Stack

| Layer          | Technology              | Version                   |
| -------------- | ----------------------- | ------------------------- |
| Monorepo       | pnpm + Turborepo        | pnpm@10.32.1, turbo@^2    |
| Runtime        | React                   | ^19                       |
| Build          | Vite / electron-vite    | Vite ^8, electron-vite ^5 |
| Routing        | React Router            | ^7                        |
| Server         | Hono                    | ^4                        |
| Desktop        | Electron                | ^41                       |
| Styling        | Tailwind CSS            | ^4 (Vite plugin)          |
| State (client) | Zustand                 | ^5                        |
| State (server) | TanStack React Query    | ^5                        |
| AI             | Vercel AI SDK           | ai@^7                     |
| Auth           | better-auth             | ^1.5                      |
| Validation     | Zod                     | ^4                        |
| i18n           | i18next + react-i18next | ^24 / ^15                 |
| TypeScript     | strict mode             | ^5.9                      |

## Monorepo Structure

```
packages/                                                                              (runtime tier)
  common/    @aibuddy/common     — Pure types + schemas (zero behavior, shared by ALL)   SHARED (isomorphic)
  core/      @aibuddy/core       — Shared backend: services, repositories, infra, agent  SERVER (Node)
  http/      @aibuddy/http       — Shared HTTP layer: h(), routing, auth, error handling SERVER (Node)
  app/       @aibuddy/app        — Client foundation: contracts, API client, UI, hooks   CLIENT (browser / Electron renderer)
  admin/     @aibuddy/web-admin  — Web-only admin surface (pages, hooks, ADMIN_MODULE)   CLIENT · web only

apps/
  web/               Web frontend (Vite + React, port 8000)
  server/            @aibuddy/server   API server (Hono + Node, port 8001)
  desktop/           @aibuddy/desktop  Electron app (electron-vite, port 8002)
  bua/               @aibuddy/bua  Chrome MV3 extension (WXT + React) — Browser Use Agent (BUA): agent's remote-control appendage inside the employee's already-logged-in browser. Internal-only tool, UX-first (no consent UI; audit + kill switch + clean lifecycle instead)
```

**Runtime tiers** — package names don't all spell out client vs server, so read them here:
**CLIENT** (browser / Electron renderer) = `app` + `web-admin` · **SERVER** (Node) = `core` + `http` ·
**SHARED** (isomorphic) = `common`. Both client packages are frontend; `web-admin` depends on `app` and is
imported only by `apps/web`. (The `web-admin` package still lives under `packages/admin/` — the directory
rename to `packages/web-admin/` is pending, blocked by a file lock while the dev server / IDE holds it.)

### Backend Package Structure

```
packages/core/src/
  index.ts           — barrel export
  app-error.ts       — business error class (shared by server + desktop)
  logger.ts          — platform-agnostic logger interface
  repositories/      — data access interfaces (12 files)
  services/          — business logic (13 files)
  infra/             — infrastructure interfaces
    file-storage.ts       FileStorage interface
    key-encryption.ts     KeyEncryption interface + createPlaintextKeyEncryption()
    oauth-token-refresher.ts  OAuthTokenRefresher interface + createNoOpOAuthTokenRefresher()
    sandbox/              sandbox implementations (Node, Daytona, E2B)
  agent/             — AI execution engine
    tools/                11 core tools
    compaction/           context compression
    prompts/              system prompts
```

### App Package Structure

```
packages/app/src/
  contracts/     — client service interfaces (XxxService)
  api/modules/   — HTTP implementations (method names match contracts)
  components/    — shared React components (shadcn/ui based)
  hooks/         — React hooks + React Query hooks
  pages/         — shared page components
  context/       — providers (Service, Router, Theme, Platform, Transport)
  i18n/          — internationalization (i18next config + locale JSON files)
  stores/        — Zustand stores
  layouts/       — main layout, sidebars
  route-config.tsx — single source for nav + routing
```

## Dependency Rules (STRICT)

- `@aibuddy/common` — depended on by EVERYTHING
- `@aibuddy/core` — server and desktop only. **Web/app must NEVER depend on this.**
- `@aibuddy/app` — web and desktop ONLY. **Server must NEVER depend on this.**
- `@aibuddy/web-admin` — **web ONLY.** Depends on `@aibuddy/app` + `@aibuddy/common`. **NEVER** imported by desktop, app,
  core, server, or bua. This one-directional wall (`admin → app`, never `app`/`desktop → admin`) is what keeps the admin
  surface physically out of the desktop bundle — the goal is "app/desktop independent of admin", not vice-versa.
- The marketing site + docs now live in a **separate repo** (`aibuddy-web`, co-located at `../aibuddy-web`),
  not in this monorepo. It depends on nothing here and deploys independently to Cloudflare Pages.
- `apps/bua` — may depend on `@aibuddy/common` ONLY. **NEVER** depend on `@aibuddy/app`, `@aibuddy/core`, or other apps.
  Runs inside the Chrome MV3 sandbox (service worker + content scripts) with no Node.js APIs

## Where Things Go

| What                          | Where                                      | Why                                                                                             |
| ----------------------------- | ------------------------------------------ | ----------------------------------------------------------------------------------------------- |
| Pure types (User, Message)    | `@aibuddy/common/types/`                    | Shared by all                                                                                   |
| Zod schemas                   | `@aibuddy/common/schemas/`                  | API boundary validation                                                                         |
| Repository interfaces         | `@aibuddy/core/repositories/`            | Data access contracts (PG/SQLite agnostic)                                                      |
| Shared business logic         | `@aibuddy/core/services/`                | Service logic shared by server + desktop                                                        |
| Infra interfaces              | `@aibuddy/core/infra/`                   | FileStorage, KeyEncryption, OAuth, Sandbox                                                      |
| Agent execution logic         | `@aibuddy/core/agent/`                   | AI streaming, tools, compaction, prompts                                                        |
| Client behavior contracts     | `@aibuddy/app/contracts/`                   | Client-only                                                                                     |
| API client modules            | `@aibuddy/app/api/modules/`                 | Method names MUST match contracts                                                               |
| Shared React components       | `@aibuddy/app/components/`                  | Web + desktop                                                                                   |
| Shared hooks                  | `@aibuddy/app/hooks/`                       | Web + desktop                                                                                   |
| Shared pages                  | `@aibuddy/app/pages/{module}/`              | Web + desktop                                                                                   |
| i18n config + locales         | `@aibuddy/app/i18n/`                        | Internationalization (en, zh)                                                                   |
| Route + nav config            | `@aibuddy/app/route-config.tsx`             | Single source for nav + routing                                                                 |
| Server routes (HTTP glue)     | `apps/server/src/routes/`                  | h() declarations + service call                                                                 |
| Server PG repositories        | `apps/server/src/repositories/`            | PostgreSQL implementations of interfaces                                                        |
| Server mappers                | `apps/server/src/mappers/`                 | PG row ↔ API type (inside repositories)                                                         |
| Server-only services          | `apps/server/src/services/`                | Execution, title, admin (not shared)                                                            |
| Server infra implementations  | `apps/server/src/infra/`                   | R2 storage, OAuth refresher                                                                     |
| Server infra utilities        | `apps/server/src/lib/`                     | h(), logger, request context                                                                    |
| Desktop IPC handlers          | `apps/desktop/src/main/handlers/`          | IPC glue → shared service call                                                                  |
| Desktop SQLite repositories   | `apps/desktop/src/main/repositories/`      | SQLite implementations of interfaces                                                            |
| Desktop infra implementations | `apps/desktop/src/main/infra/`             | SafeStorage encryption                                                                          |
| Desktop IPC wrappers          | `apps/desktop/src/renderer/ipc/`           | IPC call wrappers (like web api/modules)                                                        |
| Extension MV3 entrypoints     | `apps/bua/src/entrypoints/`                | `background/` `content/` `popup/` `options/` — WXT auto-wires the manifest via `srcDir: "src"`  |
| Extension shared modules      | `apps/bua/src/`                            | Contracts, services, context, hooks, CDP + WS clients — mirrors `@aibuddy/app`'s 5-layer pattern |
| Browser-bridge protocol       | `@aibuddy/common/schemas/browser-bridge.ts` | Zod schemas + types shared by extension and server/desktop                                      |
| Documentation (Markdown)      | `aibuddy-web` repo (separate)         | Marketing site + docs; deploys independently to Cloudflare Pages                                |

### Keep Code-Coupled Docs in Sync (anti-rot)

Some docs **describe live code** and rot when that code's behavior changes. The docs live with the marketing site (not
next to the code), so this rule is the agreed mitigation: when you materially change behavior in a mapped code area,
update the matching doc **in the same session**, **both `en` and `zh-cn`**.

`…/docs/` below = `../aibuddy-web/src/content/docs/` — the marketing site is now a separate repo, checked out
alongside this one in a co-located workspace.

| Code area (behavior change)                                                                                            | Doc to update (both langs)                                                                 |
| ---------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `packages/core/src/agent/**` — engine, compaction, tools, subagents, prompts, memory, sandbox, streaming, task loop | `…/docs/{en,zh-cn}/agent/**`                                                               |
| `apps/bua/**`, `@aibuddy/common/schemas/browser-bridge.ts`, `browser.tool.ts`                                           | `…/docs/{en,zh-cn}/bua/**`                                                                 |
| auth wiring (better-auth, sessions, JWT)                                                                               | `…/docs/{en,zh-cn}/platform/auth.md`                                                       |
| dev / deploy / env / ops scripts                                                                                       | `…/docs/{en,zh-cn}/operations/{production-deployment,self-host-aws-ec2,runtime-health}.md` |

**Scope — only doc-visible behavior/interface changes**: new/removed tools, changed schemas, renamed config keys,
altered lifecycle, new error codes. Pure refactors and renames with no doc-visible effect do NOT trigger this. The
conceptual / product docs (economics, growth, metrics, pricing, playbooks, concepts, harness-engineering,
context-engineering, claude-code, agent-skills, scenarios) are NOT code-coupled — don't touch them from code changes.

**Cross-repo caveat**: after the split, this only fires when the marketing repo is checked out alongside the code
(co-located workspace). If the docs aren't in the working tree, state in your summary that a doc update is owed.

### Documentation Conventions

Project documentation (architecture guides, technical references) lives in the separate **`aibuddy-web`** repo
(co-located at `../aibuddy-web`), under `src/content/docs/{lang}/{section}/`. The doc-authoring conventions —
diagram tool choice (Mermaid for sequence diagrams, hand-SVG otherwise), flat-modern SVG standards, dark-mode SVG, the
no-emoji rule, translation / bilingual / Chinese-punctuation rules, and frontmatter `description` openings — live in
that repo's `.claude/rules/docs.md` and `.claude/rules/doc-prose.md`. When a code change is doc-visible, update the
matching doc there (see the "Keep Code-Coupled Docs in Sync" rule above).

### README Conventions

Every `README.md` — root, `apps/*/README.md`, `packages/*/README.md` — follows 7 hard rules: (1) 30-second pitch with a
one-line positioning + key-numbers table; (2) Why → What → How order; (3) architecture visualization required (text
timing diagram or component graph — file trees alone don't count); (4) one end-to-end scenario beats a dictionary of
features; (5) README is a 5-minute overview — deep content lives in the `aibuddy-web` repo's docs and README links
out; (6) a "does NOT do" section is mandatory; (7) concrete numbers over vague adjectives.

Full rule, reference projects, and anti-patterns: [`.claude/rules/readme.md`](.claude/rules/readme.md).

## Strict Rules (DO NOT violate)

- **NEVER** import `@aibuddy/app` from `apps/server`
- **NEVER** use `class` with `implements` in app code — use factory functions (`createXxx()`)
- **NEVER** derive a `core` service's public type with `export type XxxService = ReturnType<typeof createXxxService>` —
  `core` is contract-first: author `interface XxxService` and annotate the factory `createXxxService(...): XxxService`
  so conformance is compiler-enforced. The `ReturnType` alias makes the contract an implicit shadow of the impl. See
  [Contract-first services](.claude/rules/server.md#contract-first-services-required)
- **NEVER** use TypeScript enums, namespaces, or parameter properties (`erasableSyntaxOnly: true`)
- **NEVER** call API client directly in hooks — go through contract via `useXxxService()` context
- **NEVER** put behavior in `@aibuddy/common` — only pure types, schemas, helpers. Shared logic goes in `@aibuddy/core`
- **NEVER** hardcode text in components — use `useTranslation("namespace")`
- **NEVER** write `fetch()` directly in service code — use `createRequest` / API client
- **NEVER** write business logic in routes/handlers — all logic in `@aibuddy/core` services
- **NEVER** access DB directly in routes/handlers — go through repository → service
- **NEVER** put infrastructure logic (encryption, file storage, OAuth) in repositories — use infra interfaces
- **NEVER** call `ok()`/`err()` manually in route handlers — handled by `h()` and `globalErrorHandler`
- **NEVER** use `as any` or explicit `any` type — find the correct type or use `unknown` with type narrowing
- **NEVER** use `!!` for boolean coercion — use `Boolean(x)`, or `x ?? false` when defaulting an optional
  (`!!map.get(k)?.flag` → `map.get(k)?.flag ?? false`); `!!` hides intent
- **NEVER** pick a function name whose verb hides what the function actually does — `resolveXxx` is reserved for
  canonical dereference; for fetching / construction / selection / mapping use the matching verb from
  [Function Verb Choice](#function-verb-choice--names-must-speak-the-real-action) below
- **NEVER** call `generateText()` / `generateStream()` directly — use `aiGenerateText()` / `aiGenerateStructured()` from
  `@aibuddy/core`
- **NEVER** import `@aibuddy/app` or `@aibuddy/core` from `apps/bua` — the MV3 runtime has no Node APIs and the
  workspace bundle is incompatible with extension CSP/size constraints
- **NEVER** open a WebSocket from a content script — the background service worker is the sole owner (content scripts
  are torn down on every navigation)
- **NEVER** rely on in-memory state in the background service worker — it is terminated after idle; persist via
  `chrome.storage.local`
- **NEVER** ship extension messages without a `protocolVersion` field in the handshake — the server must be able to
  reject incompatible extension versions at connect time
- **NEVER** render scraped page DOM via `innerHTML` / `dangerouslySetInnerHTML` — XSS risk from the host page
- **NEVER** hand-author `manifest.icons` entries — let `@wxt-dev/auto-icons` rasterize a single source SVG so sizes stay
  in sync
- **NEVER** issue a BUA action without going through `BrowserBridge.request()` — the background service worker is the
  sole enforcement point for the domain blocklist, audit logging, and debugger-attach lifecycle; side channels bypass
  these guarantees
- **NEVER** let the agent tool fabricate a "success" when the extension returns `error.code = "domain_blocked"` —
  surface it as a terminal error so the agent respects the blocklist boundary instead of retrying on a different tab
- **NEVER** assume "one session per domain" — session primary key is `tabId`, and the same domain can host multiple
  concurrent sessions (e.g. a user-focused tab and a BUA-window tab). UI filters, dispatcher tab-selection, and session
  lookups must key on `tabId`, not `domain`. Use `endAllSessionsForDomain` only for "stop everything on this domain"
  actions like adding a blocklist entry
- **NEVER** call `chrome.tabs.create({ active: true })` from agent-initiated paths — route through `buaWindow.openTab()`
  so the tab lands in the minimized BUA window and doesn't steal the user's focus. Use `open_tab` action's `focus: true`
  only when the user explicitly asked to see the result
- **NEVER** add a consent / approval / trust prompt to BUA — this is an internal tool, UX-first by design. Silent
  execution is the default; accountability is post-hoc via the audit log and one-click global kill, not pre-action
  gatekeeping

## Coding Conventions

### Language & Style

- **Factory functions over classes** — `createXxx()`, not `class Xxx`
- **Functional React** — function components + hooks only
- **Strict TypeScript** — `strict: true`, `noUnusedLocals`, `noUnusedParameters`
- **`void` for ignored promises** — `void asyncFn()`
- **No barrel exports in deep directories** — only `index.ts` at package root

### Naming

| Item                 | Convention                      | Example                                                                                                                                                   |
| -------------------- | ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Files                | kebab-case                      | `task-service.ts`, `auth.contract.ts`                                                                                                                     |
| Factory functions    | `createXxxYyy()`                | `createTaskService()`, `createApiClient()`                                                                                                                |
| Contract interfaces  | `{Name}Service`                 | `AuthService`, `TaskService`                                                                                                                              |
| React components     | PascalCase function             | `export function LoginPage()`                                                                                                                             |
| Hooks                | `useXxx`                        | `useSession`, `useTaskList`                                                                                                                               |
| Mapper functions     | `to{TargetType}()`              | `toTask()`, `toMessage()`, `toNewTask()`                                                                                                                  |
| DB row types         | `{Entity}Row` (mapper-internal) | `TaskRow`, `MessageRow`                                                                                                                                   |
| DB insert types      | `New{Entity}` (mapper-internal) | `NewTask`, `NewMessage`                                                                                                                                   |
| Function-input bags  | `{Name}Params`                  | `AgentLoopParams`, `UIStreamParams`, `ValidateUserSkillsParams` — required per-call input data; passed as the **primary** argument                        |
| Optional-config bags | `{Name}Options`                 | `CacheControlOptions`, `JobEnqueueOptions`, `BrowserBridgePoolOptions` — optional behavioral knobs with defaults; passed as a **secondary** argument      |
| Factory deps bags    | `{Name}Deps`                    | `CompactionDeps`, `WsServiceDeps`, `BrowserTaskEntrypointDeps` — injected services / infra; the input to `createXxx(deps)` factories                      |
| Closure state bags   | `{Name}State`                   | `StepCompactorState` — mutable runtime state shared across calls within one factory closure; not Options (no defaults), not Params (not per-call payload) |

### Function Verb Choice — names must speak the real action

A reader should predict the **category of work** from the verb alone — DB read vs. composition vs. instantiation vs.
selection vs. pure mapping. A wrong-category verb makes the call site lie: readers assume cheap when the operation is
expensive, lookup when the operation is construction. The cost shows up in review and incidents.

Pick the verb by what the function actually does, not by what feels neutral:

| Verb                                      | Use when the function …                                                                                                                                                                                                                                      | Project example                                                                                   |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------- |
| `getX` / `findX` / `loadX`                | Reads a stored value — `getX` throws on miss, `findX` returns nullable, `loadX` emphasises remote / async IO                                                                                                                                                 | `agentService.get(idOrSlug)` (throws on miss)                                                     |
| `buildX` / `composeX` / `assembleX`       | Constructs a new value by combining multiple sources (DB + tier defaults + registry) — the result is not stored                                                                                                                                              | `agentConfigService.buildRuntimeConfig()` · `promptBuilder.build()` · `toolRegistry.buildToolSet()` |
| `createX` / `tryCreateX` / `instantiateX` | Runs a factory and returns a fresh instance — symmetric with project's `createXxxService()` pattern; `tryCreate` when nullable                                                                                                                               | `createBuiltInSubagents()`                                                                        |
| `pickX` / `selectX` / `chooseX`           | Selects one (or a subset) from multiple candidates based on rules — fails open when no candidate fits                                                                                                                                                        | `pickScheduleFireTarget()` · `pickWakeTargets()`                                                  |
| `extractX` / `unpackX`                    | Pulls a few fields out of a larger input — pure projection, not composition                                                                                                                                                                                  | `extractModelAndPrompt(request)`                                                                  |
| `computeX` / `deriveX`                    | Pure computation over inputs producing a structured/scalar answer (no IO, not just a projection)                                                                                                                                                             | `computeNextRun(cronExpr, timezone)` · `computeBudget(deps, opts)`                                |
| `xFor(y)` (e.g. `trustLevelFor(source)`)  | Pure `Y → X` mapping with no IO — reads as "X for Y"                                                                                                                                                                                                         | `trustLevelFor(source)`                                                                           |
| `toX(row)` / `fromX(row)`                 | Mapper between adjacent representations (DB row ↔ API type) — see Mapper Pattern in `.claude/rules/server.md`                                                                                                                                                | `toTask(row)` · `toNewTask(input)`                                                                |
| `hydrateXFromY(value)`                    | Non-destructively backfill missing fields on `value` from a reference source `Y` (template, registry, defaults). Pure, idempotent — `current ?? defaultFromY`. Returns the input unchanged when nothing is missing. NOT "load lazy data" / NOT "build whole" | `hydrateBoardFromTemplate(board)` in `@aibuddy/common/kanban`                                      |
| `assertX` / `requireX` / `validateX`      | Throws if a precondition is violated; may return the validated value                                                                                                                                                                                         | `assertExists(userId, provider)` in `api-key-service`                                             |

**`build` vs `compute` boundary** — `build` when the output is a structured composite assembled from heterogeneous
sources; `compute` when the output is a derived single value / set computed from inputs of the same kind. `build` an
`AgentConfig`; `compute` a cron next-run timestamp.

**`resolve` is reserved for canonical dereference** — `path.resolve`, DNS resolve, Promise.resolve, module resolution.
Use `resolveX` **only** when the function performs that "given a reference, find the actual thing it points to" action.
Project-correct examples: `path.resolve`, `resolveSafely` (path), `mcpService.resolveServer` (serverId → connection
config with decrypted credentials), `resolveModel` in `agent/ai.ts` (`provider:slug` → `LanguageModel` instance).

**Rename the companions too** — when you change a function's verb, sweep its `{Name}Params` / `{Name}Result` / return-
type interfaces in the same pass. `computeActiveSkills` → `validateUserSkills` carried `ValidateUserSkillsParams/Result`
across with it; `promptBuilder.build` → `BuildPromptParams`; `pickScheduleFireTarget` → `ScheduleFireTarget` (return-
type interfaces drop the verb prefix — just the noun). Leaving the old verb on the type defeats the rename.

### Icon Conventions (Lucide)

Standard action icons — use these consistently across all pages:

| Action       | Icon               | Usage                     |
| ------------ | ------------------ | ------------------------- |
| Add / New    | `Plus`             | Buttons, FABs             |
| Edit         | `SquarePen`        | Row actions, edit buttons |
| Delete       | `Trash2`           | Destructive actions       |
| More actions | `EllipsisVertical` | Dropdown menu triggers    |
| View / Open  | `Eye`              | Detail links, preview     |
| Copy         | `Copy`             | Clipboard actions         |
| Download     | `Download`         | File/export downloads     |
| Search       | `Search`           | Search inputs             |
| Settings     | `Settings`         | Config/preferences        |
| Refresh      | `RefreshCw`        | Reload/retry              |
| Save         | `Save`             | Form submissions          |
| Close        | `X`                | Modal/panel close         |
| Filter       | `Filter`           | Filter toggles            |
| Sort         | `ChevronsUpDown`   | Sort neutral state        |
| Print        | `Printer`          | Print actions             |

**Exceptions**: `MoreHorizontal` is only used in `breadcrumb.tsx` (shadcn standard). `PlusCircle`/`MinusCircle` are only
used in diff/git visualizations, not for action buttons.

## UI Patterns

- **Page layout** — all content pages use: `h-full flex-col` → `<header>` (h-14 + border-b) → `flex-1 overflow-y-auto`
  scrollable area → centered content with `mx-auto max-w-*`
- **CSS token layer** — two-tier variable system: `--color-*` (raw values) → `--token-*` (semantic aliases). Components
  reference `var(--token-*)`. Both layers must exist in `tokens.css`
- **Sidebar** — uses `SidebarProvider asContext` + `Sidebar embedded` mode within the flex layout. Never use the default
  `SidebarProvider` wrapper (it has `w-full min-h-svh` that breaks nested flex layouts)
- **Async action buttons never resize on state change** — any button tied to an in-flight API call MUST NOT change
  width when it enters/leaves the busy state. Use the shared `SaveButton` (`components/ui/save-button.tsx`), which
  offers two width-stable patterns; pick by intent:
  1. **Label-swap** (`label` ≠ `savingLabel`, e.g. `Save`→`Saving…`) — both labels are stacked in one grid cell so the
     button sizes to the wider (busy) state. Use when the changed text is the point.
  2. **Icon-morph** (pass `icon`, keep the label constant) — the leading icon becomes the spinner while the text stays
     put; width is trivially constant. Use when space is tight or the label alone carries the meaning.
  Do NOT hand-roll `{pending ? "Saving…" : "Save"}` on a raw `<Button>`, and do NOT patch a jump with a magic `min-w-*`.
  Same principle for any bespoke state-swapping control: reserve for the widest content (or hold the text and morph a
  fixed-size icon), never let width follow the current text.

## Git Conventions

- **Branch naming**: `feat/{feature}`, `fix/{issue}`, `refactor/{scope}`
- **Commit messages**: imperative mood, lowercase, no period
  ```
  feat: add api key management page
  fix: resolve chat history loading race condition
  feat(server): add task streaming endpoint
  ```

## Commands

```bash
pnpm dev              # All apps
pnpm dev:app          # Web + Server
pnpm dev:web          # Web only (port 8000)
pnpm dev:server       # Server only (port 8001)
pnpm dev:desktop      # Desktop only (port 8002)
pnpm dev:ext          # Browser extension (WXT dev + HMR, opens a Chrome profile)
pnpm build            # Build all
pnpm build:ext        # Build extension → .output/chrome-mv3/
pnpm --filter @aibuddy/bua zip  # Package extension zip for distribution
pnpm format           # Format with Prettier
pnpm lint             # Lint all
```

> Full MV3 / WXT development guide: `.claude/rules/bua.md`
>
> Kanban — generic-first development (L1 template / L2 field type / L3 onCardMoved hook): `.claude/rules/kanban.md`
