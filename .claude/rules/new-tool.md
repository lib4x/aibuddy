# Developing a New Agent Tool

Adding a tool is **cross-package**. Missing any of the steps below leaves the tool silently broken somewhere (model
can't call it / admin UI can't assign it / chat stream renders "unknown tool" / default tier doesn't enable it).

Example: adding the `memory` tool (exposing `save_memory` + `recall_memory` to the model).

## Terminology

- **Config key** — the registry key (e.g. `"memory"`, `"filesystem"`). Stored in `tier_configs.allowed_tools`. One
  config key can expose multiple tool names to the model (tool group).
- **Tool name** — the name the model calls (e.g. `"save_memory"`, `"read_file"`). Declared in `createTools()`'s return
  object. Maps back to a config key via `TOOL_KEY_TO_NAMES` in `@zapvol/common`.

## Phase 1: Backend — Server Config

1. **Schemas** — `@zapvol/common/src/schemas/{name}.ts` (input schemas for every tool name) → export from
   `schemas/index.ts`
2. **Tool file** — `@zapvol/backend/src/agent/tools/{name}.tool.ts`
   - Export `{name}ServerConfig: ServerToolConfig` with `name` (= config key), `prompt()`, `createTools()`, optionally
     `compact()` / `toClientOutput()` / `requiredCapabilities`.
   - If tool depends on sandbox capability, early-return `{}` from `createTools()` when absent (see `memory.tool.ts`).

## Phase 2: Backend — Registration

3. **`init-tools.ts`**
   - Import the server config and call `toolRegistry.register(xxxServerConfig)` in the correct group block (core /
     system / advanced).
   - **Do NOT** re-declare tool-name mappings here — they're derived from `TOOL_KEY_TO_NAMES`
     (`@zapvol/common/ai/constants.ts`). Update that map in Phase 3 instead.
   - If the tool should be on by default for all tiers, add the config key to `ALL_TOOL_KEYS`.

## Phase 3: Common — Single Source of Truth (REQUIRED or admin UI / renderer break)

4. **Name constants** — `@zapvol/common/src/ai/constants.ts`
   - Add `TOOL_NAME_XXX = "..."` for the config key **and** every tool name.
   - Extend the `ToolName` union.
5. **`TOOL_KEY_TO_NAMES`** — add `[TOOL_NAME_XXX]: [TOOL_NAME_XXX_1, TOOL_NAME_XXX_2, ...]`. This is the **single source
   of truth** for config key ↔ tool names; backend registry and client-side assertion both derive from it.
6. **`TOOL_CONFIG_METAS`** — add one entry keyed by **config key** (not tool name) with `label` / `description` /
   `group` / `icon` (Iconify ID). This drives the Admin → Tiers checkbox list and the chat-detail tool badge.

> **Two startup assertions** will throw if anything is missed:
>
> - Backend: `assertToolRegistryConsistent()` in `init-tools.ts` — catches registry ↔ meta drift.
> - Client: `assertClientToolConfigsConsistent()` in `apps/{web,desktop}/main.tsx` — catches meta ↔ `clientToolConfigs`
>   drift.
>
> Do not silence either — fix the gap.

## Phase 4: App — Client Rendering

6. **`packages/app/src/tools/client-tool-configs.ts`** — add one entry **per tool name** (not per config key):
   - `icon` (lucide-react), `displayMode` (`"inline"` / `"panel"` / `"hitl"`), optional `component` / `inlineComponent`.
   - Without this, message-stream rendering falls back to "Unknown tool".
7. **(optional) Tool components** — `packages/app/src/tools/components/{name}.tsx` if you want rich rendering beyond the
   default inline badge.

## Phase 5: Default Tier Enablement

8. **`apps/server/scripts/db-seed.ts`** — add the **config key** to the relevant tier's `allowedTools` array (lite / pro
   / ultra). New deployments won't have the tool otherwise, even if the UI allows opting in.
9. **Existing deployments** — admin must tick the new tool in Admin → Tiers → Edit after deploy, or run a one-off
   migration.

## Phase 6: Documentation

10. **Architecture doc** — if the tool introduces a new concept (new sandbox type, new context field, new subsystem),
    document it in `apps/marketing/src/content/docs/{en,zh-cn}/architecture/`. Simple additions don't need new docs.

## Files touched — quick checklist

| File                                 | Action                                                               |
| ------------------------------------ | -------------------------------------------------------------------- |
| `common/schemas/{name}.ts`           | new input schemas                                                    |
| `common/ai/constants.ts`             | `TOOL_NAME_*` constants, `ToolName` union, `TOOL_CONFIG_METAS` entry |
| `backend/agent/tools/{name}.tool.ts` | new `ServerToolConfig`                                               |
| `backend/agent/tools/init-tools.ts`  | `toolRegistry.register()` + (maybe) `ALL_TOOL_KEYS`                  |
| `app/tools/client-tool-configs.ts`   | one entry per tool name                                              |
| `app/tools/components/{name}.tsx`    | optional rich renderer                                               |
| `server/scripts/db-seed.ts`          | `allowedTools` per tier                                              |

## Common pitfalls

- **Tool group where N tool names map to 1 config key** (like `filesystem`): meta is keyed by the config key, client
  configs are keyed by each tool name. Don't mix them up.
- **Meta added but not registered** (or vice versa): caught by `assertToolRegistryConsistent` → boot fails.
- **`save_memory` on client side, `memory` in meta** — both need to exist in their respective registries. They're not
  redundant; they live at different layers.
- **Capability-gated tools** (require `memorySandbox`, `shellSandbox`, etc.): return `{}` from `createTools()` and `""`
  from `prompt()` when the capability is absent. Don't throw.
- **Experimental tools**: if not ready for ALL_TOOL_KEYS, add to `EXPERIMENTAL_TOOL_KEYS` and import individually in
  test paths.
