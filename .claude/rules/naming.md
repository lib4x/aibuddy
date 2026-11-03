---
paths:
  - "packages/**/*.{ts,tsx}"
  - "apps/**/*.{ts,tsx}"
---

# Function Verb Choice — names must speak the real action

> The quick verb key lives in `CLAUDE.md` (Coding Conventions → Function Verb Choice). This file is the full table +
> rationale it points to.

A reader should predict the **category of work** from the verb alone — DB read vs. composition vs. instantiation vs.
selection vs. pure mapping. A wrong-category verb makes the call site lie: readers assume cheap when the operation is
expensive, lookup when the operation is construction. The cost shows up in review and incidents.

Pick the verb by what the function actually does, not by what feels neutral:

| Verb                                      | Use when the function …                                                                                                                                                                                                                                      | Project example                                                                                     |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------- |
| `getX` / `findX` / `loadX`                | Reads a stored value — `getX` throws on miss, `findX` returns nullable, `loadX` emphasises remote / async IO                                                                                                                                                 | `agentService.get(idOrSlug)` (throws on miss)                                                       |
| `buildX` / `composeX` / `assembleX`       | Constructs a new value by combining multiple sources (DB + tier defaults + registry) — the result is not stored                                                                                                                                              | `agentConfigService.buildRuntimeConfig()` · `promptBuilder.build()` · `toolRegistry.buildToolSet()` |
| `createX` / `tryCreateX` / `instantiateX` | Runs a factory and returns a fresh instance — symmetric with project's `createXxxService()` pattern; `tryCreate` when nullable                                                                                                                               | `createBuiltInSubagents()`                                                                          |
| `pickX` / `selectX` / `chooseX`           | Selects one (or a subset) from multiple candidates based on rules — fails open when no candidate fits                                                                                                                                                        | `pickScheduleFireTarget()` · `pickWakeTargets()`                                                    |
| `extractX` / `unpackX`                    | Pulls a few fields out of a larger input — pure projection, not composition                                                                                                                                                                                  | `extractModelAndPrompt(request)`                                                                    |
| `computeX` / `deriveX`                    | Pure computation over inputs producing a structured/scalar answer (no IO, not just a projection)                                                                                                                                                             | `computeNextRun(cronExpr, timezone)` · `computeBudget(deps, opts)`                                  |
| `xFor(y)` (e.g. `trustLevelFor(source)`)  | Pure `Y → X` mapping with no IO — reads as "X for Y"                                                                                                                                                                                                         | `trustLevelFor(source)`                                                                             |
| `toX(row)` / `fromX(row)`                 | Mapper between adjacent representations (DB row ↔ API type) — see Mapper Pattern in `.claude/rules/server.md`                                                                                                                                                | `toTask(row)` · `toNewTask(input)`                                                                  |
| `hydrateXFromY(value)`                    | Non-destructively backfill missing fields on `value` from a reference source `Y` (template, registry, defaults). Pure, idempotent — `current ?? defaultFromY`. Returns the input unchanged when nothing is missing. NOT "load lazy data" / NOT "build whole" | `hydrateConfigFromDefaults(cfg)` (pattern: `current ?? defaultFromY`)                               |
| `assertX` / `requireX` / `validateX`      | Throws if a precondition is violated; may return the validated value                                                                                                                                                                                         | `assertExists(userId, provider)` in `api-key-service`                                               |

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
