# CLAUDE.md — Zapvol Project Guide

## Project Overview

Zapvol is a multi-platform AI agent application (Web + Desktop) built as a pnpm monorepo with Turborepo. Core principle:
**maximum code reuse across platforms** — shared UI, hooks, contracts, and API client in packages.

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
  common/          @zapvol/common     — Pure types + schemas (zero behavior, shared by ALL)
  app/             @zapvol/app        — Client-only: contracts, API client, UI, hooks, context
  agent-core/      @zapvol/agent-core — AI agent logic (shared by server + desktop)
  i18n/            @zapvol/i18n       — Internationalization (i18next, namespace-based)

apps/
  web/             Web frontend (Vite + React, port 8000)
  server/          @zapvol/server     API server (Hono + Node, port 8001)
  desktop/         @zapvol/desktop    Electron app (electron-vite, port 8002)
  marketing/       Marketing site (Astro, port 8004)
```

## Dependency Rules (STRICT)

- `@zapvol/common` — depended on by EVERYTHING
- `@zapvol/app` — web and desktop ONLY. **Server must NEVER depend on this.**
- `@zapvol/agent-core` — server and desktop only
- `@zapvol/i18n` — app, web, desktop only
- `apps/marketing` — completely independent

## Where Things Go

| What                       | Where                          | Why                                  |
| -------------------------- | ------------------------------ | ------------------------------------ |
| Pure types (User, Message) | `@zapvol/common/types/`        | Shared by all                        |
| Zod schemas                | `@zapvol/common/schemas/`      | API boundary validation              |
| Client behavior contracts  | `@zapvol/app/contracts/`       | Client-only                          |
| API client modules         | `@zapvol/app/api/modules/`     | Method names MUST match contracts    |
| Shared React components    | `@zapvol/app/components/`      | Web + desktop                        |
| Shared hooks               | `@zapvol/app/hooks/`           | Web + desktop                        |
| Shared pages               | `@zapvol/app/pages/{module}/`  | Web + desktop                        |
| Route + nav config         | `@zapvol/app/route-config.tsx` | Single source for nav + routing      |
| Server routes (HTTP glue)  | `apps/server/src/routes/`      | h() declarations only                |
| Server business logic      | `apps/server/src/services/`    | Factory pattern, all logic here      |
| Server data transforms     | `apps/server/src/mappers/`     | DB row ↔ API type, pure functions    |
| Server infra               | `apps/server/src/lib/`         | h(), logger, errors, request context |

## Strict Rules (DO NOT violate)

- **NEVER** import `@zapvol/app` from `apps/server`
- **NEVER** use `class` with `implements` in app code — use factory functions (`createXxx()`)
- **NEVER** use TypeScript enums, namespaces, or parameter properties (`erasableSyntaxOnly: true`)
- **NEVER** call API client directly in hooks — go through contract via `useXxxService()` context
- **NEVER** put behavior (interfaces with methods) in `@zapvol/common` — only pure types, schemas, helpers
- **NEVER** hardcode text in components — use `useTranslation("namespace")`
- **NEVER** write `fetch()` directly in service code — use `createRequest` / API client
- **NEVER** write business logic in server routes — all logic in services, routes only call `h()` + service
- **NEVER** call `ok()`/`err()` manually in route handlers — handled by `h()` and `globalErrorHandler`
- **NEVER** use `as any` or explicit `any` type — find the correct type or use `unknown` with type narrowing
- **NEVER** call `generateText()` / `generateStream()` directly outside `@zapvol/agent-core` — use `aiGenerateText()` /
  `aiGenerateStructured()` from agent-core

## Coding Conventions

### Language & Style

- **Factory functions over classes** — `createXxx()`, not `class Xxx`
- **Functional React** — function components + hooks only
- **Strict TypeScript** — `strict: true`, `noUnusedLocals`, `noUnusedParameters`
- **`void` for ignored promises** — `void asyncFn()`
- **No barrel exports in deep directories** — only `index.ts` at package root

### Naming

| Item                | Convention                      | Example                                    |
| ------------------- | ------------------------------- | ------------------------------------------ |
| Files               | kebab-case                      | `task-service.ts`, `auth.contract.ts`      |
| Factory functions   | `createXxxYyy()`                | `createTaskService()`, `createApiClient()` |
| Contract interfaces | `{Name}Service`                 | `AuthService`, `TaskService`               |
| React components    | PascalCase function             | `export function LoginPage()`              |
| Hooks               | `useXxx`                        | `useSession`, `useTaskList`                |
| Mapper functions    | `to{TargetType}()`              | `toTask()`, `toMessage()`, `toNewTask()`   |
| DB row types        | `{Entity}Row` (mapper-internal) | `TaskRow`, `MessageRow`                    |
| DB insert types     | `New{Entity}` (mapper-internal) | `NewTask`, `NewMessage`                    |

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

h## Migration from Myna (IMPORTANT)

Zapvol is migrated from the Myna project (`../myna/`). When migrating or creating pages/components:

- **Layout and styling must be pixel-identical to Myna** — always cross-reference the Myna source as the ground truth
- **Page layout pattern** — all content pages use: `h-full flex-col` → `<header>` (h-14 + border-b) →
  `flex-1 overflow-y-auto` scrollable area → centered content with `mx-auto max-w-*`
- **CSS token layer** — Myna uses a two-tier variable system: `--color-*` (raw values) → `--token-*` (semantic aliases).
  Components reference `var(--token-*)`. Both layers must exist in `tokens.css`
- **Component parity** — reuse the same UI components (InputGroup, Avatar, etc.) and maintain identical DOM structure /
  class names
- **Sidebar** — uses `SidebarProvider asContext` + `Sidebar embedded` mode within the flex layout. Never use the default
  `SidebarProvider` wrapper (it has `w-full min-h-svh` that breaks nested flex layouts)
- **Myna reference path** — `../myna/` (sibling directory). When in doubt, read the Myna implementation first before
  writing new code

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
pnpm build            # Build all
pnpm format           # Format with Prettier
pnpm lint             # Lint all
```
