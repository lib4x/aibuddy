# Kanban — Generic-First Development

The kanban subsystem is **mechanism-first**: one generic data model (`fields[]` + `columnFieldKey`) handles all
verticals. 80% of new board types are pure data — one template file, zero code. This rule explains when to stay at that
layer and when to extend.

## Three-Layer Model

| Layer                   | What to add                                                                                 | Files touched                            | Reusability                           |
| ----------------------- | ------------------------------------------------------------------------------------------- | ---------------------------------------- | ------------------------------------- |
| **L1 Template**         | New `BoardTemplate` — just `fields[]` + `columnFieldKey` + i18n keys                        | 1 template + 1 locale entry per language | 100% — pure data                      |
| **L2 FieldType**        | New field shape (number / contact_picker / currency) when existing 5 types can't express it | ~6 cross-package files (see checklist)   | High — any future template can use it |
| **L3 onCardMoved hook** | Side-effect when a card transitions to a specific column (notify, sync, create task)        | 1 hook registration                      | Per-template, opt-in                  |

**Default to L1.** Promote to L2 only when a primitive type is genuinely missing; promote to L3 only when you need an
external side effect on column change.

## Template Soft-Hydration

When a `BoardTemplate` ships new visual defaults (icon / color), existing boards in DB that were created with the older
template version do NOT auto- migrate — `kanbanBoard.fields` is a snapshot taken at create time. To avoid forcing a
destructive migration every time the template gets prettier, the service applies non-destructive hydration on the
**read** path.

`hydrateBoardFromTemplate(board)` in `@aibuddy/common/kanban/hydrate-from-template.ts`:

- Touches only boards where `templateKey !== null` (user-customized boards are authoritative; never overwritten)
- Fills missing `icon` / `color` on single_select options from the live template, matched by `option.value`
- Never overwrites a value the user already set (`opt.icon ?? tplOpt.icon`)
- Pure on (board, registry); no IO; safe to call repeatedly

Wired into `kanban-service` on every method that returns a `KanbanBoard`: `listBoards`, `getBoardDetail`, `createBoard`,
`updateBoard`. Once the user saves any schema edit, `templateKey` flips to null and hydration stops applying — their
saved icons / colors become the source of truth.

**When updating template visuals:**

1. Edit the template file (e.g. `hr-candidate-pipeline.ts`)
2. Existing boards pick up the change on next read — no migration needed
3. Boards already customized (templateKey === null) are NOT affected — that's intentional, they're user property

**When the data model itself changes** (not just visuals), hydration is not the right tool — write a one-shot migration
that touches DB.

## What's Already Generic — Don't Reinvent

| Concern                        | Where it lives                                                                                                                                                                                       | Status                                  |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------- |
| Field schema persistence       | `kanbanBoard.fields` jsonb (per-board)                                                                                                                                                               | ✅ Generic                              |
| Schema validation (proposed)   | `validateBoardSchema(fields, columnFieldKey)` in `@aibuddy/common/kanban/validate-schema.ts`                                                                                                          | ✅ Pure function                        |
| Orphan-card detection          | `findOrphanedCardValues(newFields, cards)` (same file)                                                                                                                                               | ✅ Pure function                        |
| Card-value validation          | `validateCardValues(fields, values)` in `validate-values.ts`                                                                                                                                         | ✅ Pure function                        |
| Card rendering                 | `FieldDisplay` dispatches on `field.type`                                                                                                                                                            | ✅ Type-driven                          |
| Card create / edit form        | `EditCardDialog` loops `fields[]` and renders per-type input                                                                                                                                         | ✅ Type-driven                          |
| Drag / column reorder          | `KanbanBoard` + dnd-kit                                                                                                                                                                              | ✅ Generic                              |
| Stage icon / color             | `SelectOption.icon` (kebab) + `option.color` (`FieldColor`) → resolved via `stage-icons.ts`                                                                                                          | ✅ Generic                              |
| Agent integration              | `kanban_*` tools auto-discover schema; per-vertical guidance via skills                                                                                                                              | ✅ Generic                              |
| **`onCardMoved` side effects** | `BoardHooksRegistry` in `@aibuddy/backend/services/kanban-hooks.ts`; per-template hooks register at composition root; shared `spawnAgentTask` helper for the common "transition → agent task" pattern | ✅ L3 extension point live (Sales + HR) |

## L1 — Add a New Template

Single file. Example: Sales Deal Pipeline.

**Required visual signal:** every template MUST set `icon` (kebab-case from `STAGE_ICONS`). The sidebar and
template-picker render this as the per-board visual identifier; without it boards collapse to a generic
`LayoutDashboard` fallback and the list reads identical across verticals. Pick something specific to the vertical
(`users` for HR, `handshake` for Sales) — and avoid an icon already used by one of the template's own stages, since
stage icons appear in the same UI surface (column headers) and visual duplication is confusing.

1. **Create** `packages/common/src/kanban/templates/sales-deal-pipeline.ts`:

```ts
export const SALES_DEAL_PIPELINE_TEMPLATE: BoardTemplate = {
  key: "sales.deal_pipeline",
  defaultName: "Deal Pipeline",
  description: "Track deals through sales stages (lead → qualified → … → closed).",
  columnFieldKey: "stage",
  fields: [
    {
      key: "stage",
      label: "Stage",
      type: "single_select",
      options: [
        { value: "lead", label: "Lead", icon: "search", color: "muted" },
        { value: "qualified", label: "Qualified", icon: "user-check", color: "primary" },
        { value: "proposal", label: "Proposal", icon: "send", color: "warning" },
        { value: "negotiation", label: "Negotiation", icon: "message-circle", color: "warning" },
        { value: "closed_won", label: "Closed Won", icon: "trophy", color: "success" },
        { value: "closed_lost", label: "Closed Lost", icon: "x-circle", color: "destructive" },
      ],
    },
    { key: "account", label: "Account", type: "text", maxLen: 120 },
    { key: "deal_value", label: "Deal Value", type: "number", format: "currency", min: 0 },
    { key: "close_date", label: "Close Date", type: "date" },
  ],
};
```

> Live in repo: `packages/common/src/kanban/templates/sales-deal-pipeline.ts`. Use it as the reference shape for any new
> template — it exercises `number` (L2), single_select with icons, text, and date.

2. **Register** in `packages/common/src/kanban/templates/index.ts`:

```ts
export const BOARD_TEMPLATES: Record<string, BoardTemplate> = {
  [HR_CANDIDATE_PIPELINE_TEMPLATE.key]: HR_CANDIDATE_PIPELINE_TEMPLATE,
  [SALES_DEAL_PIPELINE_TEMPLATE.key]: SALES_DEAL_PIPELINE_TEMPLATE,
};
```

3. **i18n** — `packages/app/src/i18n/locales/{en,zh}/kanban.json`:

```jsonc
{
  "fields": { "stage": "Stage", "account": "Account", "close_date": "Close Date" },
  "options": {
    "stage": {
      "lead": "Lead",
      "qualified": "Qualified",
      "proposal": "Proposal",
      "negotiation": "Negotiation",
      "closed_won": "Closed Won",
      "closed_lost": "Closed Lost",
    },
  },
  "templates": {
    "sales": {
      "deal_pipeline": {
        "name": "Deal Pipeline",
        "description": "Track deals through sales stages.",
      },
    },
  },
}
```

**Done.** The board appears in the New-Board dialog, agent's `kanban_list_boards` finds it, icons + colors render on
column headers automatically.

## L2 — Add a New FieldType

Use when a domain primitive is missing (user_picker, contact_picker, percent, etc.). Cross-package sweep.

**Reference implementation: `number` FieldType** — shipped alongside the Sales Deal Pipeline. Stores integer values
(cents for `format: "currency"`, raw integer otherwise) with optional `min` / `max` bounds. Form input handles dollars ↔
cents conversion transparently; display uses `Intl.NumberFormat` for `currency` formatting. See `validate-values.ts`'s
`case "number"`, `field-display.tsx`'s `case "number"`, and `edit-card-dialog.tsx`'s `NumberControl`.

| File                                                            | Action                                                                                |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| `packages/common/src/types/kanban.ts`                           | Extend `FieldType` union + add type-specific config to `FieldDef` discriminated union |
| `packages/common/src/types/kanban.ts`                           | Extend `FieldValue` union if the new type stores a non-primitive                      |
| `packages/common/src/schemas/kanban.ts`                         | Add new zod variant to `fieldDefSchema` + extend `fieldValueSchema`                   |
| `packages/common/src/kanban/validate-values.ts`                 | Add `case "new_type":` to `validateCardValues` switch                                 |
| `packages/app/src/pages/kanban/components/field-display.tsx`    | Add `case "new_type":` for card display                                               |
| `packages/app/src/pages/kanban/components/edit-card-dialog.tsx` | Add input renderer for the new type in the per-field form                             |

**Three constraints:**

- Pure in common — never import React, never touch DOM
- Validation message keys: keep English for now (existing pattern); future refactor moves to error codes
- If the new type stores a reference (e.g. `user_picker` storing a user id), document the cleanup contract: what happens
  when the referenced entity is deleted? — currently no FK, so service-layer code must handle dangling refs (see
  `feedback_no_db_fk_prefer_app_logic`)

## L3 — Add an `onCardMoved` Hook

**Live.** Registry lives in `@aibuddy/backend/src/services/kanban-hooks.ts`; sample implementation for Sales Deal
Pipeline in `kanban-hooks-sales.ts`. Composition root on the server is `apps/server/src/routes/kanban.ts`; on the
desktop it's `apps/desktop/src/main/handlers/index.ts`.

The shape:

```ts
// packages/backend/src/services/kanban-hooks.ts
export interface CardMoveContext {
  board: KanbanBoard;
  card: KanbanCard; // post-move state
  from: string | null; // previous column value, null if unset
  to: string;
  userId: string;
}

export interface BoardHooks {
  onCardMoved?: (ctx: CardMoveContext) => Promise<void> | void;
}

export interface BoardHooksRegistry {
  register(templateKey: string, hooks: BoardHooks): void;
  fireCardMoved(ctx: CardMoveContext): void; // catches + logs all errors
}

export function createBoardHooksRegistry(): BoardHooksRegistry { ... }
```

> Logger is NOT threaded — `kanban-hooks.ts` and each vertical hook self-acquire via `getLogger("module")` (ambient).
> `HookDeps` carries only genuine dependencies (e.g. `taskService`). See [[feedback_logger_ambient_not_injected]].

Registering at composition root (server and desktop both do this):

```ts
const hooksRegistry = createBoardHooksRegistry();
registerSalesHooks(hooksRegistry, { taskService });
const kanbanService = createKanbanService(repo, hooksRegistry);
```

Inside `kanban-service.moveCard`, after persisting the move:

```ts
hooksRegistry?.fireCardMoved({
  board,
  card: updated,
  from: prevColumnValue,
  to: input.columnValue,
  userId,
});
```

**Hook authoring rules:**

- Idempotent — same (cardId, to) called twice must do the same thing once
- Never throw out of the hook — registry catches + logs, but a hook should also try/catch its own external calls so
  partial-success scenarios stay traceable
- i18n: get user locale from `user` table (`user.locale`), not from request context — hooks may run in background later
- Don't read the board / card from DB again; trust the context (the move just succeeded)
- One hook per template — if you need multiple side effects, compose them inside

**Hook deps — what to inject vs. what to inline:**

`HookDeps` (in `kanban-hooks.ts`) carries cross-cutting services any hook might need (`taskService`, future
`slackService` / `emailService` / etc). Extending it is a positive-signal decision: add a member when a SECOND hook
needs the same capability. Keep hook-local services as the hook factory's own args, not in `HookDeps`. Logger is NOT a
member — it's ambient (`getLogger`), never injected.

```ts
// In kanban-hooks.ts
const log = getLogger("kanban-hooks"); // ambient, module-scope — not a HookDeps member

export interface HookDeps {
  taskService?: TaskService; // optional — environments without it skip task creation silently
}

// Vertical hook factory signature (self-acquires its own module logger)
const log = getLogger("kanban-hooks-sales");
export function registerSalesHooks(registry: BoardHooksRegistry, deps: HookDeps): void {
  const { taskService } = deps;
  // ... destructure only what this hook uses
}

// Composition root (server route or desktop handler)
const hooksRegistry = createBoardHooksRegistry();
const taskService = createTaskService(createTaskRepository(db), log);
registerSalesHooks(hooksRegistry, { taskService });
```

**Shared task-spawn helper** — `spawnAgentTask({ ctx, taskService, milestoneKind, prompt })` in `kanban-hooks.ts` is the
abstracted task-creation mechanic shared across ≥2 vertical hooks (Sales `closed_won`, HR `placed`). It encapsulates the
`AibuddyMessage` envelope, success log, and error swallowing — the vertical hook only decides WHEN to fire and bakes its
domain context into `prompt`. Add column-gating and vertical-specific data extraction in the caller, not in the helper;
that's what keeps the helper general.

**What NOT to abstract** — column-triggered automation has many possible shapes (create-task, notify, sync external) and
pre-bundling "createTaskOnEnter(column, template)" shaves no real code (the column-check + prompt-build are the
vertical-specific parts). Promote into a helper only when ≥2 verticals genuinely share the implementation, as
`spawnAgentTask` does. Resist DRY-for-its-own-sake.

**When NOT to use a hook:**

- Synchronous validation that should block the move → put it in `kanban-service` proper
- Anything the agent should be able to undo → side effects are not transactional
- Cross-board logic → that's a separate service, hooks are scoped to one board

## i18n Conventions

| Content                                   | Locale source                              | Where stored                                                  | Translated by                                  |
| ----------------------------------------- | ------------------------------------------ | ------------------------------------------------------------- | ---------------------------------------------- |
| Template field labels                     | UI locale                                  | `kanban.json::fields.{key}`                                   | `fieldLabel(def, t)`                           |
| Template option labels                    | UI locale                                  | `kanban.json::options.{field}.{value}`                        | `optionLabel(fieldKey, opt, t)`                |
| Template name / description               | UI locale                                  | `kanban.json::templates.{vertical}.{slug}.{name,description}` | `templateName(tpl, t)` / `templateDescription` |
| **User-typed labels** (after editor save) | The locale the user was in when they typed | `kanbanBoard.fields[].options[].label` in DB                  | None — user content stays as-typed             |
| **Agent-facing labels** (in tool outputs) | English (template defaults)                | Same DB column                                                | None — agent sees raw `label`                  |
| Editor input prefill                      | UI locale (resolves via `optionLabel`)     | —                                                             | Resolved at dialog-open time                   |

**Convention — established by `add-board-dialog.tsx` and `edit-board-dialog.tsx`:** editor inputs always show the
localized value; on save, whatever's in the input goes to DB. A template-derived board edited by a zh user will end up
with Chinese labels in DB — that's correct because the same save flips `templateKey` to null (board is now
user-customized, no longer eligible for template's i18n lookup).

**Agent isolation:** `option.label` in DB is what `kanban_get_board` returns. The agent operates on `option.value` (the
stable machine key), never on label, so locale changes don't affect agent behavior. Documented in `i18n-helpers.ts`
header.

## Anti-Patterns — Do Not Do

- ❌ **A page / route per vertical** — `apps/web/src/pages/sales-deal-pipeline/`. The kanban page is one — board type is
  data, not URL structure.
- ❌ **A `<SalesDealCard />` per template** — card rendering is type-driven via `FieldDisplay`. If a board needs unique
  visual treatment, that's a sign to add a FieldType (L2), not a per-template component.
- ❌ **A `salesDealService` per template** — business logic stays in generic `kanban-service`. Per-template behavior
  goes in L3 hooks, registered at composition root, not in a parallel service.
- ❌ **Hardcoded `templateKey` branching inside `validateCardValues`** — the validator is pure on `(fields, values)`.
  Vertical-specific checks belong in either a custom FieldType's validator (L2) or a guard inside an L3 hook.
- ❌ **A new agent tool per template** (`sales_create_deal`, `hr_create_candidate`) — the existing 5 `kanban_*` tools
  are domain-agnostic. Per-vertical agent guidance lives in skills, not in tool definitions. See `kanban.tool.ts`.
- ❌ **Hand-authored stage icon PNGs / SVGs** — icons are kebab-case strings resolved via `STAGE_ICONS` in
  `stage-icons.ts`. To add an icon, extend that map (import lucide-react component, add a kebab key), never inline SVG.
- ❌ **Showing template labels' English fallback in editor inputs** — always pre-resolve via `optionLabel` /
  `fieldLabel` / `templateName` so zh users see zh values in inputs.

## Decision Tree

```
Adding a new board type?
  │
  ├─ Existing 5 FieldTypes cover all data fields?
  │   │
  │   ├─ Yes ──→  L1 only: template file + i18n entries. Done.
  │   │
  │   └─ No  ──→  L2: add the missing FieldType first (reusable), then L1.
  │
  └─ Need a side effect when a card moves to specific column X?
      │
      ├─ No  ──→  Done at L1/L2.
      │
      └─ Yes ──→  L3: register `onCardMoved` hook. If extension point
                  doesn't exist yet, build it once (one-time cost),
                  then register per-template.
```

## Where to Invest Next (ROI ordering)

1. ~~**`number` FieldType** (L2)~~ — **DONE.** Shipped with Sales Deal Pipeline. `format: "plain"` +
   `format: "currency"` (USD cents).
2. ~~**L3 `onCardMoved` extension point**~~ — **DONE.** Sales hook emits `kanban.milestone` log on closed_won /
   closed_lost. Replace with real Slack / task-creation hook when an integration target lands.
3. ~~**`contact` FieldType** (L2)~~ — **DONE.** Stores plain string (display name); UI renders Avatar (initials) +
   name + autocomplete picker sourced from board history. Free-text always allowed. Future: swap suggestion source for
   workspace users / a contacts table — storage signature unchanged
4. **`number` formatting variants** (`percent`, non-USD currency) — extend the existing `number` type's `format` enum
5. ~~**Task-creation hook**~~ — **DONE.** Sales `closed_won` now spawns an onboarding agent task via injected
   `taskService`. Idempotency is best-effort (operator dedupes on the rare race); tighter dedup needs
   `(boardId, cardId)` indexing on tasks — defer until duplicates show up
