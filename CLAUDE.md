# CLAUDE.md — Zapvol Project Guide

## Project Overview

Zapvol is a multi-platform AI agent application (Web + Desktop) built as a pnpm monorepo with Turborepo. Core principle:
**maximum code reuse across platforms** — shared UI, hooks, contracts, and API client in packages. Only storage differs
between platforms (PostgreSQL on server, SQLite on desktop).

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
| AI             | Vercel AI SDK           | ai@^6                     |
| Auth           | better-auth             | ^1.5                      |
| Validation     | Zod                     | ^4                        |
| i18n           | i18next + react-i18next | ^24 / ^15                 |
| TypeScript     | strict mode             | ^5.9                      |

## Monorepo Structure

```
packages/
  common/    @zapvol/common   — Pure types + schemas (zero behavior, shared by ALL)
  backend/   @zapvol/backend  — Shared backend: services, repositories, infra, agent, sandbox
  app/       @zapvol/app      — Client-only: contracts, API client, UI, hooks, context, i18n

apps/
  web/               Web frontend (Vite + React, port 8000)
  server/            @zapvol/server   API server (Hono + Node, port 8001)
  desktop/           @zapvol/desktop  Electron app (electron-vite, port 8002)
  marketing/         Marketing site (Astro, port 8004)
  bua/               @zapvol/bua  Chrome MV3 extension (WXT + React) — Browser Use Agent (BUA): agent's remote-control appendage inside the employee's already-logged-in browser. Internal-only tool, UX-first (no consent UI; audit + kill switch + clean lifecycle instead)
```

### Backend Package Structure

```
packages/backend/src/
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

- `@zapvol/common` — depended on by EVERYTHING
- `@zapvol/backend` — server and desktop only. **Web/app must NEVER depend on this.**
- `@zapvol/app` — web and desktop ONLY. **Server must NEVER depend on this.**
- `apps/marketing` — may depend on `@zapvol/common` ONLY (brand constants, shared schemas). **NEVER** depend on
  `@zapvol/app`, `@zapvol/backend`, or other apps — marketing deploys separately to Cloudflare Pages
- `apps/bua` — may depend on `@zapvol/common` ONLY. **NEVER** depend on `@zapvol/app`, `@zapvol/backend`, or other apps.
  Runs inside the Chrome MV3 sandbox (service worker + content scripts) with no Node.js APIs

## Where Things Go

| What                          | Where                                      | Why                                                                                             |
| ----------------------------- | ------------------------------------------ | ----------------------------------------------------------------------------------------------- |
| Pure types (User, Message)    | `@zapvol/common/types/`                    | Shared by all                                                                                   |
| Zod schemas                   | `@zapvol/common/schemas/`                  | API boundary validation                                                                         |
| Repository interfaces         | `@zapvol/backend/repositories/`            | Data access contracts (PG/SQLite agnostic)                                                      |
| Shared business logic         | `@zapvol/backend/services/`                | Service logic shared by server + desktop                                                        |
| Infra interfaces              | `@zapvol/backend/infra/`                   | FileStorage, KeyEncryption, OAuth, Sandbox                                                      |
| Agent execution logic         | `@zapvol/backend/agent/`                   | AI streaming, tools, compaction, prompts                                                        |
| Client behavior contracts     | `@zapvol/app/contracts/`                   | Client-only                                                                                     |
| API client modules            | `@zapvol/app/api/modules/`                 | Method names MUST match contracts                                                               |
| Shared React components       | `@zapvol/app/components/`                  | Web + desktop                                                                                   |
| Shared hooks                  | `@zapvol/app/hooks/`                       | Web + desktop                                                                                   |
| Shared pages                  | `@zapvol/app/pages/{module}/`              | Web + desktop                                                                                   |
| i18n config + locales         | `@zapvol/app/i18n/`                        | Internationalization (en, zh)                                                                   |
| Route + nav config            | `@zapvol/app/route-config.tsx`             | Single source for nav + routing                                                                 |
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
| Extension shared modules      | `apps/bua/src/`                            | Contracts, services, context, hooks, CDP + WS clients — mirrors `@zapvol/app`'s 5-layer pattern |
| Browser-bridge protocol       | `@zapvol/common/schemas/browser-bridge.ts` | Zod schemas + types shared by extension and server/desktop                                      |
| Documentation (Markdown)      | `apps/marketing/src/content/docs/`         | Rendered on marketing site, i18n supported                                                      |

### Keep Code-Coupled Docs in Sync (anti-rot)

Some docs **describe live code** and rot when that code's behavior changes. The docs live with the marketing site
(not next to the code), so this rule is the agreed mitigation: when you materially change behavior in a mapped code
area, update the matching doc **in the same session**, **both `en` and `zh-cn`**.

`…/docs/` below = `apps/marketing/src/content/docs/` today (becomes `zapvol-marketing/src/content/docs/` once the
marketing site is split out).

| Code area (behavior change)                                                                                            | Doc to update (both langs)                                   |
| ---------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| `packages/backend/src/agent/**` — engine, compaction, tools, subagents, prompts, memory, sandbox, streaming, task loop | `…/docs/{en,zh-cn}/agent/**`                                 |
| `apps/bua/**`, `@zapvol/common/schemas/browser-bridge.ts`, `browser.tool.ts`                                           | `…/docs/{en,zh-cn}/bua/**`                                   |
| auth wiring (better-auth, sessions, JWT)                                                                                | `…/docs/{en,zh-cn}/platform/auth.md`                         |
| dev / deploy / env / ops scripts                                                                                       | `…/docs/{en,zh-cn}/operations/{local-dev,production-deployment}.md` |

**Scope — only doc-visible behavior/interface changes**: new/removed tools, changed schemas, renamed config keys,
altered lifecycle, new error codes. Pure refactors and renames with no doc-visible effect do NOT trigger this. The
conceptual / product docs (economics, growth, metrics, pricing, playbooks, concepts, harness-engineering,
context-engineering, claude-code, agent-skills, scenarios) are NOT code-coupled — don't touch them from code changes.

**Cross-repo caveat**: after the split, this only fires when the marketing repo is checked out alongside the code
(co-located workspace). If the docs aren't in the working tree, state in your summary that a doc update is owed.

### Documentation Conventions

All project documentation (architecture guides, design docs, technical references) goes in
`apps/marketing/src/content/docs/{lang}/{section}/`. **NEVER** place `.md` files in the repo root `docs/` directory.

**File structure**: `{lang}/{section}/{slug}.md` — e.g., `zh-cn/architecture/factory-functions.md`

**Required frontmatter**:

```yaml
---
title: Document Title
description: One-line summary
lang: en # "en" or "zh-cn"
order: 1 # Sort order within section
---
```

**Section ordering** is defined in `apps/marketing/src/pages/docs/[...slug].astro` via `SECTION_ORDER`. Add new sections
there when needed.

**Images**: Place in `apps/marketing/public/docs/images/`, reference as `/docs/images/xxx.svg` in markdown. SVGs
**MUST** support dark mode — see `.claude/rules/docs.md` for template and color palette.

**Bilingual SVG pairs**: Every diagram has two files — `xxx.svg` (English, used by en docs) and `xxx_zh.svg` (Chinese,
used by zh-cn docs), placed side-by-side in the same directory. en markdown references `xxx.svg`, zh-cn markdown
references `xxx_zh.svg`. When adding/modifying a diagram, **always update both variants** to stay in sync.

**Sequence diagrams — Mermaid is the default; hand-SVG is the fallback.** Mermaid `sequenceDiagram` is fine up to a
point; past that, its uniform layout engine starts to fight the flat-modern aesthetic. Site-level config in
`apps/marketing/src/layouts/DocsLayout.astro` already sets `sequence.rightAngles: true` (self-messages become
right-angle hooks, not bezier curves), removes actor border, and tightens the dimension knobs. Authors follow these
rules; full detail in `.claude/rules/docs.md` → "Sequence diagram authoring rules":

1. **Participant alias — single line with `·` subtitle**: `participant L1 as ToolLoopAgent · settings`. **Never use
   `<br/>` in an alias** — v11's parser can silently fail to render the entire diagram (observed: `lifecycle.md`
   vanished when L1/L2/L3 used `<br/>` aliases).
2. **Tier / phase coloring — use `rect rgba(R,G,B,0.15–0.20) ... end`, NOT `box rgb(...)`.** `box` paints a full-height
   vertical stripe that dominates visually even at low opacity; `rect` is horizontal time-slice shading wrapping a
   subset of messages. Pair each rect with a `Note over A,B: ① Phase name` header using enclosed alphanumerics (`①②③…⑳`)
   for unambiguous phase order. No compound CSS `opacity` is applied — the markdown alpha is authoritative.
3. **Generic type notation in labels — no `<T>`**: `ReadableStream<Uint8Array>` in a message label is parsed as an
   unclosed HTML tag by Mermaid's `<foreignObject>` renderer and swallows the rest of the label. Use `(T)`, `of T`, or
   reword (`ReadableStream(Uint8Array)`, `byte stream`). Self-closed `<br/>` is fine.
4. **Complexity ceiling — fall back to hand-SVG** when a diagram has **all three**: ≥5 participants, ≥20 messages,
   nested `loop`/`opt` blocks combined with multi-line `<br/>` notes. `end-to-end.md` (9 actors · 26 messages) and
   `lifecycle.md` (4 actors · 29 messages · nested loops · 9 multi-line notes) are documented SVG fallbacks; the Mermaid
   source is preserved in git history and backup SVG files live in `public/docs/images/`.

**Charts — hand-write Astro components, not React chart libraries.** Recharts / Nivo / Tremor / Victory all assume
client DOM measurement and won't render under Astro static SSR (validated with `recharts@^3.8.0`: wrapper div ships, SVG
body empty). The fix is NOT `client:load` / `client:visible` — that ships 80 KB+ of React + chart-lib JS per page for a
single static diagram. Follow the `Funnel.astro` pattern: typed props + computed SVG output via `<Fragment set:html>`.
Full reasoning and component author checklist in `.claude/rules/docs.md` → "Data-driven chart components".

**Translation — DO NOT translate these to Chinese** (keep English in both text and SVG):

1. **Code identifiers** — function/variable/type names, package names, file paths (`createXxx()`, `@zapvol/common`)
2. **Technology names** — React, TypeScript, PostgreSQL, SQLite, Electron, Hono, Redis, Zod, Vite, Turborepo, etc.
3. **Spec-defined proper nouns** — terms defined by an external specification:
   - **agentskills.io patterns**: `Tool Wrapper`, `Generator`, `Reviewer`, `Inversion`, `Pipeline`, `Meta Skill`,
     `Progressive Disclosure`
   - **Skill spec levels**: `L1 Metadata`, `L2 Instructions`, `L3 Resources`, `Skill Metadata`

**Rule of thumb**: if a term is defined by an external spec or is a proper pattern/concept name, keep it English even in
Chinese text. A word's generic sense may still be translated (e.g., "file metadata" → "文件元数据"), but **the same word
as a spec level name stays English** (e.g., "L1 Metadata" stays "L1 Metadata", not "L1 元数据").

**Bilingual annotation for industry-standard technical terms**: Translating architectural/technical terms to Chinese
alone often loses precision — the English original is what developers recognize. Use the format `中文 (English)` for
these headings/labels in zh-cn SVGs and headings:

- Architectural layers: `界面层 (UI Layer)`, `服务层 (Service Layer)`, `仓储层 (Repository Layer)`, etc.
- Well-known design patterns/concepts: `依赖注入 (Dependency Injection)`, `闭包 (Closure)`, `组合根 (Composition Root)`
- When in doubt: if the English term is what a developer would search for, include it in parentheses

This applies to **headings and labels**, not prose. Running text should flow naturally in Chinese without repeating the
English on every mention.

**Bilingual density rules** (avoid visual crowding):

1. **One bilingual per term per SVG** — once `闭包 (Closure)` appears, subsequent mentions in the same SVG are just
   `闭包`
2. **Don't chain bilinguals** — `闭包 (Closure) 词法绑定 (Lexical Binding)` in one label is too dense; keep at most one
   bilingual per short label
3. **Don't repeat across parallel elements** — 3 side-by-side boxes labeled "A/B/C" only need the English annotation on
   the first one (e.g., `闭包 (Closure) A`, `闭包 B`, `闭包 C`)
4. **Check vertical spacing after adding bilinguals** — Chinese + English is denser than English alone; a layout that
   was spacious in the English original may become crowded. When in doubt, extend box heights / canvas height rather
   than letting text crowd edges. Target minimum gaps: 16px between boxes, 20px around multi-line text blocks.
5. **Skip when text would overflow** — for small pills/boxes (< 120px wide) and state labels, prefer Chinese-only. The
   English state identifier is usually visible elsewhere in the diagram's English counterpart.

**Chinese punctuation — Chinese docs MUST use full-width Chinese punctuation, NOT half-width Western punctuation.**

Applies to every `.md` under `apps/marketing/src/content/docs/zh-cn/`, every Chinese `<text>` in SVGs under
`apps/marketing/public/docs/images/*_zh.svg`, and every Mermaid label in zh-cn diagrams. Half-width punctuation in
Chinese prose looks like a translation artifact and breaks visual rhythm with surrounding CJK characters.

Mapping — replace LEFT with RIGHT in Chinese contexts:

| Half-width (wrong in Chinese) | Full-width (correct)                               | Unicode         |
| ----------------------------- | -------------------------------------------------- | --------------- |
| `,`                           | `，`                                               | U+FF0C          |
| `.` (sentence end)            | `。`                                               | U+3002          |
| `:`                           | `：`                                               | U+FF1A          |
| `;`                           | `；`                                               | U+FF1B          |
| `?`                           | `？`                                               | U+FF1F          |
| `!`                           | `！`                                               | U+FF01          |
| `(...)` around Chinese        | `（...）`                                          | U+FF08 / U+FF09 |
| `"..."` quotes                | `"..."` (curly U+201C/U+201D — project convention) |

**Keep half-width** in these contexts even inside zh-cn docs:

- Inside fenced code blocks and inline `code spans`
- Inside URLs, file paths, and identifiers (`@zapvol/common`, `src/foo.ts`)
- Inside pure English phrases / proper nouns (`Load when …`, `Chrome MV3`)
- Around numbers (`~100 tokens`, `3–5 个 skill`) — keep half-width digits + ASCII range dashes
- Bilingual annotation parens around English term, per existing rule (`闭包 (Closure)` uses half-width parens to wrap
  the English term — this is the documented exception)

**Em-dash**: project convention is single `—` (U+2014) with surrounding spaces, used as a parenthetical break
(`Skill —— 这是 ...`). Both single `—` and double `——` are acceptable; pick one and stay consistent within a document.
Do NOT use hyphen-minus `--` as a substitute.

**Self-check before commit**: search the zh-cn file for `[,.?!:;]` followed by a CJK character — almost always a bug.
Common slip: writing the file in an editor that auto-substitutes ASCII commas inside paragraphs that started in English.

### Description & Body Openings

Frontmatter `description` is rendered as a visible subtitle under H1 (`DocsLayout.astro:521-522`), not just SEO meta —
so duplicating it in the body's first paragraph creates a double-print at the top of the page. 8 hard rules: (1) no
audience-label prefix (`Agent 系统作者：` / `All readers —` / `Skill authors —`); (2) description carries the hook, body
goes straight to `## 第一节` — don't paraphrase description in a pre-H2 lead paragraph; (3) for judgment-type docs
(practices/, harness-engineering/), follow the 4-beat cadence — 定位 → 代价 → 命名 → 范围; (4) reference docs
(claude-code/, agent/) can keep TOC-style descriptions if specific enough (named modules, concrete numbers); (5) lead
with counterintuitive claim or concrete number, not meta-description ("本篇讨论 X 的设计与判断" is wrong); (6) section
headings are claims, not abstract nouns (`## 每次会话都从零开始`, not `## 核心挑战`); (7) no `## 这篇文档解决什么`
meta-sections; (8) en `description` avoids `: ` (half-width colon + space) — YAML parses it as key/value separator.
Reader test: "然后呢？" = hook landed; "所以呢？" = meta-description, rewrite.

Full rule, reference exemplars, and anti-pattern checklist: [`.claude/rules/doc-prose.md`](.claude/rules/doc-prose.md).

### README Conventions

Every `README.md` — root, `apps/*/README.md`, `packages/*/README.md` — follows 7 hard rules: (1) 30-second pitch with a
one-line positioning + key-numbers table; (2) Why → What → How order; (3) architecture visualization required (text
timing diagram or component graph — file trees alone don't count); (4) one end-to-end scenario beats a dictionary of
features; (5) README is a 5-minute overview — deep content lives in `apps/marketing/src/content/docs/` and README links
out; (6) a "does NOT do" section is mandatory; (7) concrete numbers over vague adjectives.

Full rule, reference projects, and anti-patterns: [`.claude/rules/readme.md`](.claude/rules/readme.md).

## Strict Rules (DO NOT violate)

- **NEVER** import `@zapvol/app` from `apps/server`
- **NEVER** use `class` with `implements` in app code — use factory functions (`createXxx()`)
- **NEVER** use TypeScript enums, namespaces, or parameter properties (`erasableSyntaxOnly: true`)
- **NEVER** call API client directly in hooks — go through contract via `useXxxService()` context
- **NEVER** put behavior in `@zapvol/common` — only pure types, schemas, helpers. Shared logic goes in `@zapvol/backend`
- **NEVER** hardcode text in components — use `useTranslation("namespace")`
- **NEVER** write `fetch()` directly in service code — use `createRequest` / API client
- **NEVER** write business logic in routes/handlers — all logic in `@zapvol/backend` services
- **NEVER** access DB directly in routes/handlers — go through repository → service
- **NEVER** put infrastructure logic (encryption, file storage, OAuth) in repositories — use infra interfaces
- **NEVER** call `ok()`/`err()` manually in route handlers — handled by `h()` and `globalErrorHandler`
- **NEVER** use `as any` or explicit `any` type — find the correct type or use `unknown` with type narrowing
- **NEVER** pick a function name whose verb hides what the function actually does — `resolveXxx` is reserved for
  canonical dereference; for fetching / construction / selection / mapping use the matching verb from
  [Function Verb Choice](#function-verb-choice--names-must-speak-the-real-action) below
- **NEVER** call `generateText()` / `generateStream()` directly — use `aiGenerateText()` / `aiGenerateStructured()` from
  `@zapvol/backend`
- **NEVER** import `@zapvol/app` or `@zapvol/backend` from `apps/bua` — the MV3 runtime has no Node APIs and the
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

| Verb                                      | Use when the function …                                                                                                                                                                                                                                      | Project example                                                    |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------ |
| `getX` / `findX` / `loadX`                | Reads a stored value — `getX` throws on miss, `findX` returns nullable, `loadX` emphasises remote / async IO                                                                                                                                                 | `agentService.get(idOrSlug)` (throws on miss)                      |
| `buildX` / `composeX` / `assembleX`       | Constructs a new value by combining multiple sources (DB + tier defaults + registry) — the result is not stored                                                                                                                                              | `agentConfigService.buildAgentConfig()` · `promptBuilder.build()` |
| `createX` / `tryCreateX` / `instantiateX` | Runs a factory and returns a fresh instance — symmetric with project's `createXxxService()` pattern; `tryCreate` when nullable                                                                                                                               | `createBuiltInSubagents()` · `toolRegistry.instantiateTools()`     |
| `pickX` / `selectX` / `chooseX`           | Selects one (or a subset) from multiple candidates based on rules — fails open when no candidate fits                                                                                                                                                        | `pickScheduleFireTarget()` · `pickWakeTargets()`                   |
| `extractX` / `unpackX`                    | Pulls a few fields out of a larger input — pure projection, not composition                                                                                                                                                                                  | `extractModelAndPrompt(request)`                                   |
| `computeX` / `deriveX`                    | Pure computation over inputs producing a structured/scalar answer (no IO, not just a projection)                                                                                                                                                             | `computeNextRun(cronExpr, timezone)` · `computeBudget(deps, opts)` |
| `xFor(y)` (e.g. `trustLevelFor(source)`)  | Pure `Y → X` mapping with no IO — reads as "X for Y"                                                                                                                                                                                                         | `trustLevelFor(source)`                                            |
| `toX(row)` / `fromX(row)`                 | Mapper between adjacent representations (DB row ↔ API type) — see Mapper Pattern in `.claude/rules/server.md`                                                                                                                                                | `toTask(row)` · `toNewTask(input)`                                 |
| `hydrateXFromY(value)`                    | Non-destructively backfill missing fields on `value` from a reference source `Y` (template, registry, defaults). Pure, idempotent — `current ?? defaultFromY`. Returns the input unchanged when nothing is missing. NOT "load lazy data" / NOT "build whole" | `hydrateBoardFromTemplate(board)` in `@zapvol/common/kanban`       |
| `assertX` / `requireX` / `validateX`      | Throws if a precondition is violated; may return the validated value                                                                                                                                                                                         | `assertExists(userId, provider)` in `api-key-service`              |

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
pnpm --filter @zapvol/bua zip  # Package extension zip for distribution
pnpm format           # Format with Prettier
pnpm lint             # Lint all
```

> Full MV3 / WXT development guide: `.claude/rules/bua.md`
>
> Kanban — generic-first development (L1 template / L2 field type / L3 onCardMoved hook): `.claude/rules/kanban.md`
