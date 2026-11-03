# CLAUDE.md — Aibuddy Project Guide

## Project Overview

Aibuddy is a multi-platform AI agent application (Web + Desktop) built as a pnpm monorepo with Turborepo. Core
principle: **maximum code reuse across platforms** — shared UI, hooks, contracts, and API client in packages. Only
storage differs between platforms (PostgreSQL on server, SQLite on desktop).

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
  logger/    @aibuddy/logger     — Logger contract + ambient setLogger/getLogger (0 dep) SHARED (isomorphic)
  errors/    @aibuddy/errors     — AppError business class + error-description helpers    SHARED (isomorphic)
  tool/      @aibuddy/tool       — Tool DEFINITION contract: ServerToolConfig/defineTool/  SHARED-ish (Node)
                                    ToolContext/ports/tool-discovery (registry stays in core)
  ai/        @aibuddy/ai         — AI-SDK wrapper: model resolve, gen/stream, retry       SERVER (Node)
  sandbox/   @aibuddy/sandbox    — Sandbox abstraction + node/daytona/e2b impls         SERVER (Node)
  memory/    @aibuddy/memory     — Agent cross-session memory (store/service/extract)     SERVER (Node)
  skill/     @aibuddy/skill      — Skill registry/parser/policy/ports (SkillStorage etc.)  SERVER (Node)
  knowledge/ @aibuddy/knowledge  — Knowledge base: service/outline/summarizer/extract+port SERVER (Node)
  compaction/@aibuddy/compaction — Context compression engine + token estimation + repo ports SERVER (Node)
  workbench/ @aibuddy/workbench  — Workbench domain: service + repo-port + workbench.tool (WorkbenchAccess) SERVER (Node)
  trigger/   @aibuddy/trigger    — Schedule management + event matching/delivery + repository ports       SERVER (Node)
  core/      @aibuddy/core       — Shared backend: services, repositories, infra, agent  SERVER (Node)
  http/      @aibuddy/http       — Shared HTTP layer: h(), routing, auth, error handling SERVER (Node)
  app/       @aibuddy/app        — Client foundation: contracts, API client, UI, hooks   CLIENT (browser / Electron renderer)
  web-admin/ @aibuddy/web-admin  — Web-only admin surface (pages, hooks, ADMIN_MODULE)   CLIENT · web only

apps/
  web/               Web frontend (Vite + React, port 8000)
  server/            @aibuddy/server   API server (Hono + Node, port 8001)
  desktop/           @aibuddy/desktop  Electron app (electron-vite, port 8002)
```

> **Browser capability (direction, 2026-08):** browser-use is desktop-only, via the user's own chrome-devtools MCP
> server (installed per-user). There is no bundled browser extension; the web app offers no browser-use surface.

**Runtime tiers** — package names don't all spell out client vs server, so read them here: **CLIENT** (browser /
Electron renderer) = `app` + `web-admin` · **SERVER** (Node) = `core` + `http` · **SHARED** (isomorphic) = `common` +
`logger`. Both client packages are frontend; `web-admin` depends on `app` and is imported only by `apps/web`. `logger`
is a zero-dep leaf (like `common`): it holds only the `Logger` contract + ambient installer — the concrete impls (server
pino wrapper, desktop console) stay in the apps and call `setLogger()`.

### Backend Package Structure

```
packages/core/src/
  index.ts           — barrel export
  repositories/      — data access interfaces
  services/          — business logic
    proactive/
      pipelines/     — typed composition: context, assessment, persistence, authorization, dispatch and execution
      assessment/    — versioned prompt, structured model output, evidence/rule validation (no execution ports)
      scenarios/     — host-defined scenario rules, context builders, existing native Nudge policy
      control/       — authenticated human hold and explicit ownership management (no model or execution)
      execution/     — readiness, atomic dispatch contracts, bounded reminder adapter and legacy durable chat wake
  infra/             — infrastructure interfaces
    file-storage.ts       FileStorage interface + createLocalFileStorage()
    key-encryption.ts     KeyEncryption interface + createPlaintextKeyEncryption()
    oauth-token-refresher.ts  OAuthTokenRefresher interface + createNoOpOAuthTokenRefresher()
  agent/             — AI execution engine (irreducible: agent-loop + tools + context + prompts stay in core)
    tools/                ~27 engine-primitive tool DEFINITIONS + tool-registry + init-tools (orchestration).
                          The DEFINITION contract lives in @aibuddy/tool; capability tools live in their own
                          packages (memory/knowledge/skill) and are registered here. Each tool self-reports its
                          capability via `ServerToolConfig<…, TExtra>` (DIP); injected bag `AgentToolServices`
                          in agent/types.ts. RuntimeContext (context.ts) structurally satisfies `ToolContext`.
    prompts/              system prompts
    subagents/            built-in subagent types (knowledge subagent, etc.)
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

**Direction**: `core` (+ `http`) → capability packages (`memory`/`knowledge`/`skill`/`workbench`/`trigger`) → `tool` →
leaves (`ai`/`sandbox`/`compaction`/`errors`/`logger`/`common`). Never a back-edge — a leaf never imports `core`.

- `@aibuddy/common` — pure types + schemas; depended on by EVERYTHING.
- `@aibuddy/logger` — zero-dep leaf; the `Logger` contract + ambient `setLogger`/`getLogger`. Any tier may depend on it;
  the host app installs the impl once. Backend modules log via `getLogger("module")`.
- `@aibuddy/errors` — zero-dep leaf; the `AppError` business-error class (`AppError.notFound/.validation/…`, thrown by
  every service) + error-description helpers. `core` re-exports `AppError` for back-compat.
- `@aibuddy/ai` — Node leaf; the AI-SDK wrapper (`aiGenerateText/Structured`, `aiStream*`, `createModel`, retry,
  telemetry) — the **one** place `@ai-sdk/*` is imported for generation. Deps: `common`-tier + `errors` + `logger`.
  **Web/app must NEVER depend on this** (Node-only).
- `@aibuddy/sandbox` — Node leaf; `ISandbox` + `createSandbox` (node/daytona/e2b). Deps: `common` + `logger`. **Web/app
  must NEVER depend on this** (Node-only).
- `@aibuddy/compaction` — Node leaf; context-compression engine + `estimateTokens` + tool-compaction hook contract +
  compaction repo ports (`SnapshotRepository`/`ToolCompactionRepository`). Deps: `ai` + `common` + `errors` + `logger` +
  `sandbox`. **Web/app must NEVER depend on this** (Node-only).
- `@aibuddy/tool` — Node leaf; the tool DEFINITION contract only: `ServerToolConfig`/`defineTool`, the narrowed
  `ToolContext`, capability ports (KnowledgeAccess/WorkbenchAccess/DeliverySink — DIP), subagent contracts. Deps:
  `common` + `sandbox` + `compaction`. The REGISTRY + agent-loop stay in `core`. **Web/app must NEVER depend on this**
  (Node-only).
- `@aibuddy/memory` — Node leaf; agent cross-session memory + its `memory_*` tools. Deps: `ai` + `sandbox` + `common` +
  `logger`. Depended on by `core`, `server`. **Web/app must NEVER depend on this** (Node-only).
- `@aibuddy/knowledge` — Node leaf; knowledge-base service + its `knowledge` tool + `KnowledgeRepository` port. Deps:
  `ai` + `common` + `errors` + `logger`. The agent reaches it via the injected `KnowledgeAccess` port. **Web/app must
  NEVER depend on this** (Node-only).
- `@aibuddy/skill` — Node leaf; skill registry/parser/policy/activation + its `view_skill` tool + skill ports
  (`SkillStorage`/`SkillMetaCache`). Deps: `common` + `logger` + `sandbox` (type-only). Impls stay with the host
  (`createFsSkillStorage` in `core`, R2/Redis in `server`). **Web/app must NEVER depend on this** (Node-only).
- `@aibuddy/workbench` — Node leaf; the workbench domain (recruiting/BD opportunity radar): `createWorkbenchService` +
  `WorkbenchRepository` port + its `workbench` tool. Deps: `common` + `errors` + `logger` + `tool`. The agent reaches it
  via the injected `WorkbenchAccess` port. **Web/app must NEVER depend on this** (Node-only).
- `@aibuddy/trigger` — Node capability; schedule service/repository/scheduler contracts + cron utilities, event
  matching, durable delivery service and lease ports. Deps: `common` + `errors` + `logger` + `cron-parser`; never
  imports `core`. Core owns proactive policies and task-specific actions; hosts own transactions, queues and repository
  implementations. Server Nudge is the first event subscriber (transactional activity outbox, PostgreSQL polling);
  desktop events are not wired yet. Core's existing schedule exports are compatibility re-exports. **Web/app must NEVER
  depend on this.**
- `@aibuddy/core` — shared backend; **server and desktop only. Web/app must NEVER depend on this.**
- `@aibuddy/app` — client foundation; **web and desktop ONLY. Server must NEVER depend on this.**
- `@aibuddy/web-admin` — **web ONLY.** Deps: `app` + `common`. NEVER imported by desktop/app/core/server — this
  one-directional wall (`admin → app`, never the reverse) keeps the admin surface out of the desktop bundle.
- Marketing site + docs live in a **separate repo** (`aibuddy-web`, co-located at `../aibuddy-web`); depends on nothing
  here, deploys independently to Cloudflare Pages.

## Where Things Go

| What                          | Where                                 | Why                                                              |
| ----------------------------- | ------------------------------------- | ---------------------------------------------------------------- |
| Pure types (User, Message)    | `@aibuddy/common/types/`              | Shared by all                                                    |
| Zod schemas                   | `@aibuddy/common/schemas/`            | API boundary validation                                          |
| Repository interfaces         | `@aibuddy/core/repositories/`         | Data access contracts (PG/SQLite agnostic)                       |
| Shared business logic         | `@aibuddy/core/services/`             | Service logic shared by server + desktop                         |
| Infra interfaces              | `@aibuddy/core/infra/`                | FileStorage, KeyEncryption, OAuth, Sandbox                       |
| Agent execution logic         | `@aibuddy/core/agent/`                | AI streaming, tools, compaction, prompts                         |
| Client behavior contracts     | `@aibuddy/app/contracts/`             | Client-only                                                      |
| API client modules            | `@aibuddy/app/api/modules/`           | Method names MUST match contracts                                |
| Shared React components       | `@aibuddy/app/components/`            | Web + desktop                                                    |
| Shared hooks                  | `@aibuddy/app/hooks/`                 | Web + desktop                                                    |
| Shared pages                  | `@aibuddy/app/pages/{module}/`        | Web + desktop                                                    |
| i18n config + locales         | `@aibuddy/app/i18n/`                  | Internationalization (en, zh)                                    |
| Route + nav config            | `@aibuddy/app/route-config.tsx`       | Single source for nav + routing                                  |
| Server routes (HTTP glue)     | `apps/server/src/routes/`             | h() declarations + service call                                  |
| Server PG repositories        | `apps/server/src/repositories/`       | PostgreSQL implementations of interfaces                         |
| Server mappers                | `apps/server/src/mappers/`            | PG row ↔ API type (inside repositories)                          |
| Server-only services          | `apps/server/src/services/`           | Execution, title, admin (not shared)                             |
| Server infra implementations  | `apps/server/src/infra/`              | R2 storage, OAuth refresher                                      |
| Server infra utilities        | `apps/server/src/lib/`                | h(), logger, request context                                     |
| Desktop IPC handlers          | `apps/desktop/src/main/handlers/`     | IPC glue → shared service call                                   |
| Desktop SQLite repositories   | `apps/desktop/src/main/repositories/` | SQLite implementations of interfaces                             |
| Desktop infra implementations | `apps/desktop/src/main/infra/`        | SafeStorage encryption                                           |
| Desktop IPC wrappers          | `apps/desktop/src/renderer/ipc/`      | IPC call wrappers (like web api/modules)                         |
| Documentation (Markdown)      | `aibuddy-web` repo (separate)         | Marketing site + docs; deploys independently to Cloudflare Pages |

### Keep Code-Coupled Docs in Sync (anti-rot)

Some docs **describe live code** and rot when that code's behavior changes. The docs live with the marketing site (not
next to the code), so this rule is the agreed mitigation: when you materially change behavior in a mapped code area,
update the matching doc **in the same session**, **both `en` and `zh-cn`**.

`…/docs/` below = `../aibuddy-web/src/content/docs/` — the marketing site is now a separate repo, checked out alongside
this one in a co-located workspace.

| Code area (behavior change)                                                                                         | Doc to update (both langs)                                                                 |
| ------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `packages/core/src/agent/**` — engine, compaction, tools, subagents, prompts, memory, sandbox, streaming, task loop | `…/docs/{en,zh-cn}/agent/**`                                                               |
| auth wiring (better-auth, sessions, JWT)                                                                            | `…/docs/{en,zh-cn}/platform/auth.md`                                                       |
| dev / deploy / env / ops scripts                                                                                    | `…/docs/{en,zh-cn}/operations/{production-deployment,self-host-aws-ec2,runtime-health}.md` |

**Scope — only doc-visible behavior/interface changes**: new/removed tools, changed schemas, renamed config keys,
altered lifecycle, new error codes. Pure refactors and renames with no doc-visible effect do NOT trigger this. The
conceptual / product docs (economics, growth, metrics, pricing, playbooks, concepts, harness-engineering,
context-engineering, claude-code, agent-skills, scenarios) are NOT code-coupled — don't touch them from code changes.

**Cross-repo caveat**: after the split, this only fires when the marketing repo is checked out alongside the code
(co-located workspace). If the docs aren't in the working tree, state in your summary that a doc update is owed.

### Documentation Conventions

Project documentation (architecture guides, technical references) lives in the separate **`aibuddy-web`** repo
(co-located at `../aibuddy-web`), under `src/content/docs/{lang}/{section}/`. The doc-authoring conventions — diagram
tool choice (Mermaid for sequence diagrams, hand-SVG otherwise), flat-modern SVG standards, dark-mode SVG, the no-emoji
rule, translation / bilingual / Chinese-punctuation rules, and frontmatter `description` openings — live in that repo's
`.claude/rules/docs.md` and `.claude/rules/doc-prose.md`. When a code change is doc-visible, update the matching doc
there (see the "Keep Code-Coupled Docs in Sync" rule above).

### README Conventions

Every `README.md` (root, `apps/*`, `packages/*`) is a 5-minute overview: 30-second pitch + key-numbers table,
Why→What→How order, a required architecture visualization (not just a file tree), one end-to-end scenario, a mandatory
"does NOT do" section, concrete numbers over adjectives. Full rules + anti-patterns:
[`.claude/rules/readme.md`](.claude/rules/readme.md).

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
| Optional-config bags | `{Name}Options`                 | `CacheControlOptions`, `JobEnqueueOptions` — optional behavioral knobs with defaults; passed as a **secondary** argument                                  |
| Factory deps bags    | `{Name}Deps`                    | `CompactionDeps`, `WsServiceDeps` — injected services / infra; the input to `createXxx(deps)` factories                                                   |
| Closure state bags   | `{Name}State`                   | `StepCompactorState` — mutable runtime state shared across calls within one factory closure; not Options (no defaults), not Params (not per-call payload) |

### Function Verb Choice — names must speak the real action

Name a function by the **category of work** its verb implies — a wrong-category verb makes the call site lie (reader
assumes a cheap lookup, gets an expensive construction). Quick key (full table + rationale + examples in
[`.claude/rules/naming.md`](.claude/rules/naming.md)):

- `getX`/`findX`/`loadX` — read stored (`get` throws on miss, `find` nullable, `load` remote IO)
- `buildX`/`composeX`/`assembleX` — construct by combining multiple sources (not stored)
- `createX`/`tryCreateX` — run a factory, return a fresh instance
- `pickX`/`selectX`/`chooseX` — choose among candidates by rules
- `extractX`/`unpackX` — pure projection of a few fields out of a larger input
- `computeX`/`deriveX` — pure computation (no IO, not just projection)
- `xFor(y)` — pure `Y → X` map · `toX(row)`/`fromX(row)` — mapper between adjacent reps
- `hydrateX` — non-destructively backfill missing fields (`current ?? defaultFromY`)
- `assertX`/`requireX`/`validateX` — throw on precondition
- **`resolveX` is reserved for canonical dereference ONLY** (path/DNS/Promise/module resolution, `provider:slug` →
  model) — never for fetching / building / selecting.

When you change a verb, rename its `{Name}Params` / `{Name}Result` companions in the same pass.

### Icon Conventions (Lucide) & UI Patterns

Standard action-icon map (Add→`Plus`, Edit→`SquarePen`, Delete→`Trash2`, …), page layout, CSS token layer, sidebar mode,
width-stable async buttons (`SaveButton`), and the corner-radius ladder live in
[`.claude/rules/client.md`](.claude/rules/client.md). Two invariants worth keeping in mind everywhere: **async action
buttons never resize on state change**, and **a nested element's corner radius is always ≤ its parent's**.

## Git Conventions

- **Branch naming**: `feat/{feature}`, `fix/{issue}`, `refactor/{scope}`
- **Commit messages**: imperative mood, lowercase, no period
  ```
  feat: add api key management page
  fix: resolve chat history loading race condition
  feat(server): add task streaming endpoint
  ```

## Database Migrations (STRICT — prevents prod schema drift)

Dev and prod use **different** paths, and that gap is the trap:

- **Dev** — `db:push` syncs the schema straight into your local DB. It writes **no migration file**.
- **Prod** — the container entrypoint runs `db:migrate`, which applies **only committed migration FILES** (drizzle
  tracks them in `drizzle.__drizzle_migrations`). A schema change shipped without a generated migration leaves prod's
  schema **stale** → the app breaks on missing columns/tables. This is exactly what corrupted the migration chain before
  it was squashed to a single baseline.

**The rule — every schema change that ships carries its migration:**

1. Edit `apps/server/src/db/schemas/*.ts`.
2. `pnpm --filter=@aibuddy/server db:generate` — generates `NNNN_name.sql` + updates the journal + snapshot.
3. **Review the generated SQL** — drizzle can't detect a column _rename_ and emits `drop + add` (data loss); catch it
   here.
4. Commit the migration file **together with** the schema change (never one without the other).
5. Deploy — the entrypoint's `db:migrate` applies it. Idempotent, forward-only.

`db:push` is for **throwaway local iteration only** — never a ship path. drizzle is forward-only (no `down`): roll back
with a restore + a new corrective migration, and always back up before migrating prod. Data backfills are **not** DDL —
write them as separate one-off scripts, not inside a generated migration.

CI enforces what drizzle can't (`.github/workflows/db-migrations.yml`): a **drift guard** (fails if `db:generate` would
produce anything → schema changed without a committed migration), `drizzle-kit check` (collision detection), and an
**empty-DB `db:migrate` + `db:bootstrap:prod`** apply test. Don't bypass a red migrations check — fix the gap.

## Commands

```bash
pnpm dev              # All apps
pnpm dev:app          # Web + Server
pnpm dev:web          # Web only (port 8000)
pnpm dev:server       # Server only (port 8001)
pnpm dev:desktop      # Desktop only (port 8002)
pnpm build            # Build all
pnpm format           # Format with Prettier
pnpm lint             # Lint all
```
