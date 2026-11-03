# Developing a New Agent Tool

Adding a tool is **cross-package**. Missing any of the steps below leaves the tool silently broken somewhere (model
can't call it / admin UI can't assign it / chat stream renders "unknown tool" / default tier doesn't enable it).

Example: adding the `memory` tool (exposing `save_memory` + `recall_memory` to the model).

## Terminology

- **Config key** — the registry key (e.g. `"memory"`, `"filesystem"`). Stored in `tier_configs.allowed_tools`. One
  config key can expose multiple tool names to the model (tool group).
- **Tool name** — the name the model calls (e.g. `"save_memory"`, `"read_file"`). Declared in `createTools()`'s return
  object. Maps back to a config key via `TOOL_KEY_TO_NAMES` in `@aibuddy/common`.

## Tool prompts: constitution vs. usage manual (REQUIRED)

Keep these responsibilities separate for every new or updated tool:

| Surface                                              | Responsibility                                                                                                                             | Exclude                                                                                                             |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------- |
| `{TOOL}_INSTRUCTIONS` → `instructions()`             | **Constitution**: concise principles, obligations, authority and judgment boundaries. Name the tool when stating its responsibility.       | Invocation steps, parameter reference, return structures, implementation details, and long lists of examples.       |
| `{TOOL}_DESCRIPTION` → `defineTool({ description })` | **Usage manual**: concrete invocation scenarios, relevant exceptions, sequencing, and observable effects needed to use the tool correctly. | Repeated constitutional policy, schema reference, and runtime details that do not affect the model's next decision. |
| `inputSchema`                                        | **Input contract**: field meanings, types, enum values, defaults, and constraints. Put parameter explanations in schema descriptions.      | Parallel parameter definitions in either prompt.                                                                    |

- Do not reuse one prompt constant for both `instructions()` and `description`, or copy the same text into both.
- Keep the constitution short. Put how to operate the tool in its usage manual; return `""` from `instructions()` when
  the tool has no additional principles to establish.
- The usage manual must be specific enough to distinguish applicable requests from likely misuse. Explain scenarios and
  workflow rather than restating `inputSchema` fields, enum lists, defaults, or validation constraints.
- Do not reproduce complete return JSON or output types. Describe only outcomes or result semantics the model needs for
  its next decision; keep the structural contract in output types/schemas.
- Review the three surfaces together: each fact has one authoritative home, and a change must not leave conflicting
  copies in another surface.

## Phase 1: Backend — Server Config

1. **Schemas** — `@aibuddy/common/src/schemas/{name}.ts` (input schemas for every tool name) → export from
   `schemas/index.ts`
2. **Tool file** — `@aibuddy/core/src/agent/tools/{name}.tool.ts`
   - Export `{name}ServerConfig: ServerToolConfig` with `name` (= config key), `instructions()`, `createTools()`,
     optionally `compact()` / `toClientOutput()` / `requiredCapabilities`.
   - If tool depends on sandbox capability, early-return `{}` from `createTools()` when absent (see `memory.tool.ts`).

## Phase 2: Backend — Registration

3. **`init-tools.ts`**
   - Import the server config and call `toolRegistry.register(xxxServerConfig)` in the correct group block (core /
     system / advanced).
   - **Do NOT** re-declare tool-name mappings here — they're derived from `TOOL_KEY_TO_NAMES`
     (`@aibuddy/common/ai/constants.ts`). Update that map in Phase 3 instead.
   - If the tool should be on by default for all tiers, add the config key to `ALL_TOOL_KEYS`.

## Phase 3: Common — Single Source of Truth (REQUIRED or admin UI / renderer break)

4. **Name constants** — `@aibuddy/common/src/ai/constants.ts`
   - Add `TOOL_NAME_XXX = "..."` for the config key **and** every tool name.
   - Extend the `ToolName` union.
5. **`TOOL_KEY_TO_NAMES`** — add `[TOOL_NAME_XXX]: [TOOL_NAME_XXX_1, TOOL_NAME_XXX_2, ...]`. This is the **single source
   of truth** for config key ↔ tool names; backend registry and client-side assertion both derive from it.
6. **`TOOL_CONFIG_METAS`** — add one entry keyed by **config key** (not tool name) with `label` / `description` /
   `group` / `icon` (kebab-case lucide name, e.g. `"circle-help"`) / optional `riskLevel`. Drives Admin → Tiers checkbox
   list, agent-edit tool chips, and chat-detail tool badges. `icon` is a string identifier — common can't import React
   components, so the actual lucide-react import lives in `app/tools/tool-icons.ts` (Phase 4).
7. **`tools.json` locales** — add per-key `label` / `description` to `packages/app/src/i18n/locales/{en,zh}/tools.json`
   under `items.<key>`. Missing entries fall back to canonical English in TOOL_CONFIG_METAS, so this is recommended but
   non-fatal. Tool **labels** stay English even in zh (project rule — see `feedback_tool_labels_english.md`); only
   `description` is translated.

> **Three startup assertions** will throw if anything is missed:
>
> - Backend: `assertToolRegistryConsistent()` in `init-tools.ts` — catches registry ↔ meta drift.
> - Client: `assertClientToolConfigsConsistent()` in `apps/{web,desktop}/main.tsx` — catches meta ↔ `clientToolConfigs`
>   drift (per-tool-name renderers).
> - Client: `assertToolIconsConsistent()` in same file — catches `TOOL_CONFIG_METAS.icon` ↔ `TOOL_ICONS` drift
>   (per-config-key lucide-react component).
>
> Do not silence any of them — fix the gap.

## Phase 4: App — Client Rendering

8. **`packages/app/src/tools/client-tool-configs.tsx`** — add one entry **per tool name** (not per config key):
   - `icon` (lucide-react component, **not** an Iconify string), `displayMode` (`"inline"` / `"panel"` / `"hitl"`),
     optional `component` / `inlineComponent`.
   - Without this, message-stream rendering falls back to "Unknown tool".
9. **`packages/app/src/tools/tool-icons.ts`** — capability-level icon registry (per **config key**).
   - Import the lucide-react component you named in `TOOL_CONFIG_METAS.icon` (Phase 3).
   - Add `"<kebab-case-name>": ComponentName` to `TOOL_ICONS`.
   - Used by admin tier panel / agent-edit / chat-detail tool list. Different from `client-tool-configs.tsx` — that's
     per-tool-name (per action); this is per-config-key (per capability). When the action verb matches the capability
     noun, leave `clientToolConfigs[name].icon` to default; only diverge when semantics genuinely differ.
10. **(optional) Tool components** — `packages/app/src/tools/components/{name}.tsx` if you want rich rendering beyond
    the default inline badge.

## Phase 5: Default Tier Enablement

11. **`apps/server/scripts/db-seed.ts`** — add the **config key** to the relevant tier's `allowedTools` array (lite /
    pro / ultra). New deployments won't have the tool otherwise, even if the UI allows opting in.
12. **Existing deployments** — admin must tick the new tool in Admin → Tiers → Edit after deploy, or run a one-off
    migration.

## Phase 6: Documentation

13. **Architecture doc** — if the tool introduces a new concept (new sandbox type, new context field, new subsystem),
    document it in the `aibuddy-web` repo's docs (`src/content/docs/{en,zh-cn}/architecture/`). Simple additions don't
    need new docs.

## Files touched — quick checklist

| File                                  | Action                                                               |
| ------------------------------------- | -------------------------------------------------------------------- |
| `common/schemas/{name}.ts`            | new input schemas                                                    |
| `common/ai/constants.ts`              | `TOOL_NAME_*` constants, `ToolName` union, `TOOL_CONFIG_METAS` entry |
| `core/agent/tools/{name}.tool.ts`     | new `ServerToolConfig`                                               |
| `core/agent/tools/init-tools.ts`      | `toolRegistry.register()` + (maybe) `ALL_TOOL_KEYS`                  |
| `app/tools/client-tool-configs.tsx`   | one entry per tool name (per action)                                 |
| `app/tools/tool-icons.ts`             | one entry per config key (lucide-react component)                    |
| `app/i18n/locales/{en,zh}/tools.json` | `items.<key>.{label,description}` — label stays English in zh        |
| `app/tools/components/{name}.tsx`     | optional rich renderer                                               |
| `server/scripts/db-seed.ts`           | `allowedTools` per tier                                              |

## Common pitfalls

- **Tool group where N tool names map to 1 config key** (like `filesystem`): meta is keyed by the config key, client
  configs are keyed by each tool name. Don't mix them up.
- **Meta added but not registered** (or vice versa): caught by `assertToolRegistryConsistent` → boot fails.
- **`save_memory` on client side, `memory` in meta** — both need to exist in their respective registries. They're not
  redundant; they live at different layers.
- **Capability-gated tools** (require `memorySandbox`, `shellSandbox`, etc.): return `{}` from `createTools()` and `""`
  from `instructions()` when the capability is absent. Don't throw.
- **Experimental tools**: if not ready for ALL_TOOL_KEYS, add to `EXPERIMENTAL_TOOL_KEYS` and import individually in
  test paths.

## Built-in subagent pattern (for tools with internal ReAct loops)

Some tools have a useful unit that is a _loop_, not a single action — e.g. the knowledge subagent's search → read →
answer chain often runs several steps for one task. Exposing the raw tool to the main agent forces the main context to
host that loop, which multiplies token cost by main-conversation length.

The project's solution is to wrap such tools in a **built-in subagent**: code-defined (not DB-backed) subagent types
registered in `packages/core/src/agent/subagents/`. The main agent reaches them via the standard `task` tool; the raw
loop-bearing tool is filtered out of the main agent's loadout via `INTERNAL_ONLY_TOOLS`.

**Reach for this pattern when**:

- The tool's common workflow is ≥ 5 calls and follows an observe → decide → act → observe rhythm
- Between steps the main agent has nothing useful to contribute (no cross-domain reasoning needed)
- Intermediate state (selectors, element references, tab ids) is only meaningful to the tool itself

**Don't use this pattern for**:

- Single-action tools (`read_file`, `grep`, `memory.save`) — no loop to wrap
- Tools where the main agent legitimately needs to reason between steps using other capabilities

**Recipe** (roughly — see `knowledge-subagent.ts` as the reference implementation):

1. Register the underlying tool in `init-tools.ts` as normal (Phase 2 above).
2. Create `packages/core/src/agent/subagents/{name}-subagent.ts` exporting:
   - `SUBAGENT_TYPE` slug (e.g. `"knowledge"`)
   - Factory `create{Name}Subagent(deps)` that returns a `SubagentDefinition | null`. The tier's `allowedTools` list is
     the gate — return null if the tier's gate tool is absent.
   - `{NAME}_SUBAGENT_INSTRUCTIONS` — **role-specific** guidance only: identity, delivery contract (`complete` shape),
     terminal-error escalation. Do NOT duplicate tool-level reference material that the tool's own `{TOOL}_PROMPT` (or
     equivalent) already covers.
3. Register the factory in `subagents/index.ts`:
   - Add to `createBuiltInSubagents()`
   - Add the tool key to `INTERNAL_ONLY_TOOLS_SET` (so it's stripped from main-agent loadouts)
   - Add the subagent type to `BUILT_IN_SUBAGENT_TYPES` (so DB `agents` rows with the same slug are skipped with a
     warning instead of shadowing the built-in)
4. No Phase 3 / 4 / 5 changes are needed beyond the underlying tool's own registration. The `task` tool already
   auto-exposes any registered subagent type.
5. Rollback: add a feature flag check inside the subagents module (e.g. `ENABLE_BUILTIN_XXX_SUBAGENT`). When off,
   `createBuiltInSubagents` returns `[]` AND `INTERNAL_ONLY_TOOLS_SET` is effectively empty — main agent regains direct
   tool access as the pre-change fallback.

**Prompt split** (critical — avoids 2× bloat):

- **Tool prompts**: the constitution and usage manual above remain role-neutral. The manual covers actions and
  actionable error handling; parameter definitions stay in `inputSchema`.
- **Subagent instructions**: role-specific — "you are X, deliver via `complete`, escalate terminal errors by ...".

Both are assembled together for the subagent, but each avoids duplicating the other.
