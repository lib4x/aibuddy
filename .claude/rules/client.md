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
  use `matchTriggerWidth` only when the dropdown should match that trigger exactly. Do not change shared `SelectItem`
  spacing to fix one page.

## Icon Conventions (Lucide)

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
- **Async action buttons never resize on state change** — any button tied to an in-flight API call MUST NOT change width
  when it enters/leaves the busy state. Use the shared `SaveButton` (`components/ui/save-button.tsx`), which offers two
  width-stable patterns; pick by intent:
  1. **Label-swap** (`label` ≠ `savingLabel`, e.g. `Save`→`Saving…`) — both labels are stacked in one grid cell so the
     button sizes to the wider (busy) state. Use when the changed text is the point.
  2. **Icon-morph** (pass `icon`, keep the label constant) — the leading icon becomes the spinner while the text stays
     put; width is trivially constant. Use when space is tight or the label alone carries the meaning. Do NOT hand-roll
     `{pending ? "Saving…" : "Save"}` on a raw `<Button>`, and do NOT patch a jump with a magic `min-w-*`. Same
     principle for any bespoke state-swapping control: reserve for the widest content (or hold the text and morph a
     fixed-size icon), never let width follow the current text.
- **Corner radius — one ladder, keyed to footprint + nesting depth.** Radius is a _derived_ value, not a per-component
  taste call. Five steps off `--radius` (10px): `sm` 6 · `md` 8 · `lg` 10 · `xl` 14 · `full` ∞. Three governing laws:
  (A) radius grows with the element's area — a bigger surface carries a bigger radius without losing its center; a
  smaller element stays closer to square so it never looks bloated. (B) A nested element's radius must be **≤ its
  parent's** — a child corner larger than its container reads as "bursting" the edge (the single most jarring source of
  mismatch). (C) Pills/circles — badge, avatar, switch, status dot, progress bar — are always `full`: shape-driven,
  size-independent, outside the ladder. Assignments: `full` = badge/avatar/switch/dot/progress-bar · `sm` (6) =
  menu/dropdown/list items nested inside an overlay · `md` (8) = button/input/textarea/select/popover/tooltip **and the
  standalone icon tile** · `lg` (10) = dialog/tabs-list · `xl` (14) = card/large panel.
  - **Standalone icon tile** = a square box (`size-6`…`size-14`) centering one icon/logo over a `bg-*`/gradient. Always
    `rounded-md`, **regardless of the box size** — same tier as a button, because they're visually equal weight. Never
    `rounded-lg/xl/2xl/full` on one. (Exception: a chip that visually belongs to a square-`AgentAvatar` cluster matches
    the avatars, not this tier.) No raw radius values (`rounded-[13px]`) anywhere — stay on the ladder.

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
