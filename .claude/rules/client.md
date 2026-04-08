---
paths:
  - "packages/app/**/*.{ts,tsx,json}"
  - "apps/web/**/*.{ts,tsx}"
  - "apps/desktop/**/*.{ts,tsx}"
---

# Client Development Guide

## Contract → API Module → Context Injection

```
@zapvol/common/types/       → Data types (shared by all)
@zapvol/app/contracts/       → Client behavior interfaces
@zapvol/app/api/modules/     → HTTP implementations (method names MUST match contract)
@zapvol/app/context/         → React Context injection
@zapvol/app/hooks/           → React Query hooks (call contract via context)
@zapvol/app/pages/           → UI components
```

API module method names **MUST match** contract interface names exactly. Web passes API modules directly as services;
Desktop uses factory only when mixing IPC + API.

## Hooks call Contracts via Context (never API client directly)

```typescript
// CORRECT
const chat = useChatService();
return useQuery({ queryKey: ["chat", "list"], queryFn: () => chat.listChats() });

// WRONG — breaks Desktop
return useQuery({ queryFn: () => api.chat.listChats() });
```

## React Query Conventions

- Keys: `[domain, action, ...params]` — `["chat", "list"]`, `["task", "messages", id]`
- Hook naming: `use{Domain}{Action}` — `useChatList()`, `useCreateTask()`
- Mutations use `onSuccess` invalidation
- All hooks in `@zapvol/app/src/hooks/queries/use-{domain}.ts`

## UI Conventions

- Base components: shadcn/ui from `@zapvol/app/components/ui/`
- Class merging: `cn()` from `@/lib/utils`
- Styling: Tailwind CSS v4. No inline styles, no CSS modules
- Theme: semantic tokens (`bg-background`, `text-foreground`, `text-muted-foreground`)
- Icons: `lucide-react`

## i18n

- Namespace-based: `locales/{lang}/{namespace}.json`
- Usage: `const { t } = useTranslation("auth"); t("login")`
- Languages: `en`, `zh`. Fallback: `en`
- **NEVER** hardcode text in components

## Platform Differences

| Aspect          | Web                        | Desktop                                   |
| --------------- | -------------------------- | ----------------------------------------- |
| Router          | `BrowserRouter`            | `HashRouter`                              |
| Auth            | better-auth client (HTTP)  | Local stub / future remote API            |
| Data access     | API module passed directly | IPC → SQLite repository + @zapvol/backend |
| Agent transport | HTTP POST → SSE            | IPC → main process → AI SDK               |
| Service wiring  | `api.chat` passed as-is    | `createChatService()` from `ipc/`         |
| Backend logic   | @zapvol/backend + PG repo  | @zapvol/backend + SQLite repo             |

Platform visibility controlled by `platform` field in `route-config.tsx` (`"web"`, `"desktop"`, `"both"`).

## Desktop Architecture (main process)

```
handlers/        → IPC glue only: ipcMain.handle + service call (like server routes)
repositories/    → SQLite implementations of @zapvol/backend interfaces
validators/      → Desktop-specific validators (API key validation via real API calls)
db/              → SQLite schema + init
```

Services come from `@zapvol/backend`, assembled in `handlers/index.ts` with SQLite repositories.

## Client Path Aliases

- `@zapvol/common`, `@zapvol/app` — workspace packages
- `@/*` — resolves to `./src/*` within each package
- In apps/web and apps/desktop: `@` resolves to `packages/app/src` (via Vite alias)

## Import Order

React → third-party → `@zapvol/common` → `@zapvol/app` → other `@zapvol/*` → `@/` aliases → relative
