# Desktop Tool Credentials — Startup Detection & Graceful Gating (Tavily / Exa)

> Status: **design draft** (approved decisions: *soft nudge* detection + *dedicated tool-credential store*).
> Scope: desktop BYOK experience for tool-service API keys. Server behavior unchanged.

## 1. Problem

Desktop already detects one prerequisite at startup — the **model**. It does **not** detect the API keys that
several agent tools silently depend on. The concrete cases today:

| Env var          | Tool(s)                                   | Purpose                          |
| ---------------- | ----------------------------------------- | -------------------------------- |
| `TAVILY_API_KEY` | `tavily_search`                           | Web search (fundamental)         |
| `EXA_API_KEY`    | `exa_people_search`, `exa_company_search` | People / company search (BD, career) |

These are the **only** external-service tool keys in the codebase.

### Why it breaks on desktop

- `tavily-search.tool.ts:38` → `tavily1 = tavily()` and `exa-search.tool.ts:34` → `new Exa(process.env.EXA_API_KEY)`
  read **`process.env` directly** — not the desktop `apiKeyService`, not injected context.
- On the **server** this works: `TAVILY_API_KEY` / `EXA_API_KEY` are deployment env vars (shared, optional).
- On the **desktop**, nothing ever sets those env vars, so:
  1. **No real gating.** `apps/server/.env.example` claims *"Without it, the tool is simply disabled."* — that is
     **false today**. There is no guard; `tavily()` / `new Exa(undefined)` **throw** at first call → the model gets a
     tool error mid-run.
  2. **No way to supply the key.** Desktop only has UI for LLM *provider* keys (`api_key` table).
  3. **No startup detection.** Nothing tells the user web search is dead.

## 2. Current architecture (what we reuse)

**Model hard-gate** — `apps/desktop/src/renderer/desktop-setup-gate.tsx`:

```
useApiKeyList() + useUserModelList()  → both empty ?  → bounce every surface to /settings/api-keys (amber banner)
```

Correct as a **hard** gate: no model ⇒ nothing can run.

**DIP tool-capability injection** (the pattern we mirror) —
`AgentToolServices` (`packages/core/src/agent/types.ts:26`) is the wiring bag; it is merged into each tool's
`createTools(deps)` at `agent-loop.ts:247` (`deps = { ...toolServices, ... }` → `toolRegistry.buildToolSet`). A tool
declares only what it needs via `TExtra`, e.g. `task.tool.ts:154` → `{ knowledgeService?: KnowledgeAccess }`, and
**self-omits when the capability is absent** (`inherit-context.tool.ts:67` guards on `deps.memoryService`).

Tavily/Exa never joined this pattern — that is the root cause.

## 3. Design principle — model is *hard*, tool keys are *soft*

The model is a **hard requirement** (app is useless without it → route-bounce is right). Tavily/Exa are **optional
capability enhancers**. So the new detection must **never block the app**. Shape:

- **Absent key ⇒ tool cleanly disabled** (not a crash, not a mid-run tool error).
- **User can add the key** via a desktop settings surface.
- **Status surfaced softly**: a settings status row + a one-time dismissible toast. No route-bounce.

Priority framing: **Tavily = strongly recommended** (web search is core to an agent). **Exa = optional** (only the
recruiting / BD / career modules use it).

## 4. Proposed design — four layers

### Layer 1 — DIP seam `ToolCredentials` + real gating (core; fixes server too)

Add a capability port next to the existing ones in `@aibuddy/tool` (`packages/tool/src/ports.ts`, alongside
`KnowledgeAccess` / `WorkbenchAccess` / `DeliverySink`):

```ts
/** Third-party tool-service secrets, injected at the composition root.
 *  Presence of a field enables the corresponding tool (DIP: same "presence enables" rule
 *  as memoryService / knowledgeService). Never contains LLM provider keys. */
export interface ToolCredentials {
  readonly tavily?: string;
  readonly exa?: string;
}
```

Thread it through the wiring bag — `AgentToolServices` (`agent/types.ts:26`):

```ts
export interface AgentToolServices {
  // …existing…
  toolCredentials?: ToolCredentials;
}
```

Each search tool declares it as `TExtra` and gates on it. The tool no longer reads `process.env` — the **composition
root becomes the single place env is read** (see Layer 5):

```ts
// tavily-search.tool.ts
export const tavilySearchServerConfig: GroupToolConfig<{ toolCredentials?: ToolCredentials }> = {
  ...tavilySearchBaseConfig,
  instructions: async ({ toolCredentials }) => (toolCredentials?.tavily ? TAVILY_SEARCH_INSTRUCTIONS : ""),
  createTools: async ({ toolCredentials }) => {
    const apiKey = toolCredentials?.tavily;
    if (!apiKey) return {};                      // ← the real "simply disabled", no throw
    return { [tavilySearchBaseConfig.name]: defineTool({ /* client = tavily({ apiKey }) */ }) };
  },
  compact: /* unchanged */,
};
```

`exa-search.tool.ts` mirrors this for both `exa_people_search` and `exa_company_search`, gating on
`toolCredentials?.exa`. The module-level singleton client is replaced by a small `Map<apiKey, client>` cache (still one
client per key, no per-call reconstruction).

> This alone makes the `.env.example` "simply disabled" promise **true on both platforms** — the server also stops
> throwing when its env var is unset.

### Layer 2 — Desktop tool-credential store (dedicated, *not* `api_key`)

A separate store keeps LLM-provider semantics clean and avoids polluting the model hard-gate's `hasKey` count.

- **SQLite schema** `apps/desktop/src/main/db/schemas/tool-credential.ts`:
  ```ts
  export const toolCredential = sqliteTable("tool_credential", {
    provider: text("provider").primaryKey(),      // "tavily" | "exa"
    encryptedKey: text("encrypted_key").notNull(),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  });
  ```
- **Core interface** `packages/core/src/repositories/tool-credential-repository.ts` (`ToolCredentialRepository`:
  `list()` returns presence-only rows, `get(provider)`, `upsert`, `remove`).
- **Core service** `packages/core/src/services/tool-credential-service.ts`
  (`createToolCredentialService(repo, keyEncryption): ToolCredentialService`) — encrypt on write, decrypt on read,
  reusing `createSafeStorageKeyEncryption()` (same as `api-key-service.ts`). Contract-first per CLAUDE.md
  (`interface ToolCredentialService` + annotated factory).
- **SQLite repo** `apps/desktop/src/main/repositories/tool-credential-repository.ts`.

### Layer 3 — Entry UI + status surface (desktop-only)

- **Contract / API** `packages/app/src/contracts/tool-credential.contract.ts` + IPC wrapper
  `apps/desktop/src/renderer/ipc/tool-credential-service.ts` (desktop-only; web never wires it).
- **React Query hooks** `packages/app/src/hooks/queries/use-tool-credential.ts`:
  - `useToolCredentialStatus()` → `{ tavily: boolean; exa: boolean }` — **presence only, never the secret**.
  - `useSetToolCredential()` / `useRemoveToolCredential()`.
- **Settings section** — a "Search & Integrations" block. Cleanest home is the existing `/settings/api-keys` page
  (already the setup hub), rendered **only on desktop** (platform gate). Each row:
  ```
  Web search (Tavily)   [ enabled ✓ | ⚠ add key ]   [ paste key ▸ ]
  People search (Exa)   [ enabled ✓ | ⚠ add key ]   [ paste key ▸ ]
  ```
  Labels stay English (project rule); descriptions translated.

### Layer 4 — Soft startup detection (the "other check")

A small, **additive** nudge that does **not** touch the hard-gate logic:

- New component `apps/desktop/src/renderer/tool-key-nudge.tsx`, mounted **beside** `DesktopSetupGate`'s children
  (never inside its redirect branch). Logic: once the hard gate is satisfied (model + provider key present) **and**
  `useToolCredentialStatus().tavily === false` **and** not previously dismissed (localStorage flag) → show a single
  dismissible toast: *"Web search is off — add a Tavily key to enable it."* with a "Set up" button → settings.
- Exa gets **no** startup toast (it's feature-scoped); only the settings status row.

## 5. Composition roots — where env / DB is read

| Root                                                              | `toolCredentials` source                                            |
| ----------------------------------------------------------------- | ------------------------------------------------------------------- |
| **Server** agent run (`apps/server/src/services/**` → run-task-turn) | `{ tavily: process.env.TAVILY_API_KEY, exa: process.env.EXA_API_KEY }` — unchanged behavior |
| **Desktop** agent run (`apps/desktop/src/main/handlers/agent-stream.ts`) | decrypt both from `toolCredentialService`, build the bag           |

`packages/core/src/services/agent/run-task-turn.ts` threads `toolCredentials` into `AgentToolServices` the same way it
threads `knowledgeService` / `workbenchService` today. No new plumbing shape — one more optional field.

Env is now read **only at the roots**, never inside the tool files.

## 6. Files touched (checklist)

| File                                                                        | Action                                             |
| --------------------------------------------------------------------------- | -------------------------------------------------- |
| `packages/tool/src/ports.ts`                                                | new `ToolCredentials` port                         |
| `packages/core/src/agent/types.ts`                                          | add `toolCredentials?` to `AgentToolServices`      |
| `packages/core/src/agent/tools/tavily-search.tool.ts`                       | gate on `toolCredentials.tavily`, drop `process.env` |
| `packages/core/src/agent/tools/exa-search.tool.ts`                          | gate on `toolCredentials.exa`, drop `process.env`  |
| `packages/core/src/services/agent/run-task-turn.ts`                         | thread `toolCredentials` into `toolServices`       |
| `packages/core/src/repositories/tool-credential-repository.ts`              | new interface                                       |
| `packages/core/src/services/tool-credential-service.ts`                     | new service (contract-first)                        |
| `packages/core/src/index.ts`                                                | export new types                                    |
| `apps/server/src/services/**` (agent exec wiring)                           | build `toolCredentials` from env                   |
| `apps/desktop/src/main/db/schemas/tool-credential.ts`                       | new SQLite schema + migration                      |
| `apps/desktop/src/main/repositories/tool-credential-repository.ts`          | new SQLite repo                                    |
| `apps/desktop/src/main/handlers/index.ts`                                   | wire service                                        |
| `apps/desktop/src/main/handlers/tool-credential-handler.ts`                 | new IPC handler                                    |
| `apps/desktop/src/main/handlers/agent-stream.ts`                            | inject decrypted `toolCredentials` into the run    |
| `apps/desktop/src/main/preload/index.ts`                                    | whitelist IPC channels                             |
| `apps/desktop/src/renderer/ipc/tool-credential-service.ts`                  | new IPC wrapper                                    |
| `apps/desktop/src/renderer/main.tsx`                                        | wire desktop service + mount nudge                 |
| `apps/desktop/src/renderer/tool-key-nudge.tsx`                              | new soft-nudge component                           |
| `packages/app/src/contracts/tool-credential.contract.ts`                    | new contract                                       |
| `packages/app/src/context/service-context.tsx`                              | optional service + `useToolCredentialService`      |
| `packages/app/src/hooks/queries/use-tool-credential.ts`                     | new hooks                                          |
| `packages/app/src/pages/settings/api-key-page.tsx` (or sibling)             | desktop-only "Search & Integrations" section       |
| `packages/app/src/i18n/locales/{en,zh}/*.json`                              | status/description strings (labels stay English)   |

## 7. Rollout & migration

- **Desktop DB**: additive `tool_credential` table — new migration only, no data backfill (`db:push`).
- **Server**: zero behavior change; env-absent now disables the tool instead of throwing — a strict improvement.
- **Rollback**: if `toolCredentials` is never injected (any isolated path — subagent, benchmark, unit test), both
  search tools self-omit. Nothing crashes; they're simply absent. This is the same "presence enables" fallback the
  other capability tools already rely on.

## 8. Non-goals

- **No per-user tool keys on web.** Web keeps platform-managed env keys; the management surface is desktop-only.
- **No hard gate.** Missing Tavily/Exa never blocks the app (unlike the model).
- **No validation round-trip in v1.** Store + presence status only; a "test key" button can come later (mirrors
  `createDesktopApiKeyValidator` if desired).
- **No new tools.** Only wiring existing `tavily_search` / `exa_*` to a real credential source.
