---
paths:
  - "packages/app/**/*.{ts,tsx,json}"
  - "apps/web/**/*.{ts,tsx}"
  - "apps/desktop/**/*.{ts,tsx}"
---

# Client Development Guide

## Contract → API Module → Context Injection

```
@aibuddy/common/types/       → Data types (shared by all)
@aibuddy/app/contracts/       → Client behavior interfaces
@aibuddy/app/api/modules/     → HTTP implementations (method names MUST match contract)
@aibuddy/app/context/         → React Context injection
@aibuddy/app/hooks/           → React Query hooks (call contract via context)
@aibuddy/app/pages/           → UI components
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
- All hooks in `@aibuddy/app/src/hooks/queries/use-{domain}.ts`

## UI Conventions

- Base components: shadcn/ui from `@aibuddy/app/components/ui/`
- Class merging: `cn()` from `@/lib/utils`
- Styling: Tailwind CSS v4. No inline styles, no CSS modules
- Theme: semantic tokens (`bg-background`, `text-foreground`, `text-muted-foreground`)
- **Card surfaces follow the skin setting** — a surface that visually reads as a card MUST get its frame from the
  skin-aware classes, never hardcoded `border` / `shadow-sm` / `shadow-md`. The Appearance → Card Style setting
  (`cardSkin: "bordered" | "shadow"`) is applied as `<html data-card-skin>`, which switches `--card-*` / `--elevated-*`
  variables. Use the `<Card>` component (`components/ui/card.tsx`), or the `.card` class for a standalone page panel, or
  `.surface-elevated` / `.surface-elevated-soft` for chat-stream inline cards. Hardcoding `border`/`shadow` makes the
  card ignore the setting (the exact bug `PanelCard` used to have). Non-cards — chips, inputs, popovers/overlays (which
  always elevate), dashed placeholders — are exempt.
- Icons: `lucide-react`
- Select/dropdown width is call-site design, not shared-component surgery. For short filters such as time, sort, status,
  and page size, set a fixed trigger/content width that keeps the longest localized option on one line without leaving a
  large gap before the checkmark. For long filters such as source, task, team, and project, allocate a wider trigger and
  use `matchTriggerWidth` only when the dropdown should match that trigger exactly.

## i18n

- Namespace-based: `locales/{lang}/{namespace}.json`
- Usage: `const { t } = useTranslation("auth"); t("login")`
- Languages: `en`, `zh`. Fallback: `en`
- **NEVER** hardcode text in components

## Platform Differences

| Aspect          | Web                        | Desktop                                 |
| --------------- | -------------------------- | --------------------------------------- |
| Router          | `BrowserRouter`            | `HashRouter`                            |
| Auth            | better-auth client (HTTP)  | Local stub / future remote API          |
| Data access     | API module passed directly | IPC → SQLite repository + @aibuddy/core |
| Agent transport | HTTP POST → SSE            | IPC → main process → AI SDK             |
| Service wiring  | `api.chat` passed as-is    | `createChatService()` from `ipc/`       |
| Backend logic   | @aibuddy/core + PG repo    | @aibuddy/core + SQLite repo             |

Platform visibility controlled by `platform` field in `route-config.tsx` (`"web"`, `"desktop"`, `"both"`).

## Desktop Architecture (main process)

```
handlers/        → IPC glue only: ipcMain.handle + service call (like server routes)
repositories/    → SQLite implementations of @aibuddy/core interfaces
validators/      → Desktop-specific validators (API key validation via real API calls)
db/              → SQLite schema + init
```

Services come from `@aibuddy/core`, assembled in `handlers/index.ts` with SQLite repositories.

## Client Path Aliases

- `@aibuddy/common`, `@aibuddy/app` — workspace packages
- `@/*` — resolves to `./src/*` within each package
- In apps/web and apps/desktop: `@` resolves to `packages/app/src` (via Vite alias)

## Import Order

React → third-party → `@aibuddy/common` → `@aibuddy/app` → other `@aibuddy/*` → `@/` aliases → relative
