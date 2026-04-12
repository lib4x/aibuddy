---
title: Memory System
description: Sandbox filesystem-based cross-session persistent memory — auto-extraction, explicit save, smart recall
lang: en
order: 5
---

## Overview

Zapvol's memory system enables AI Agents to persist knowledge across conversations — user preferences, project context,
past corrections. Memories are stored as `.md` files in a dedicated Memory Sandbox, operated through the `ISandbox`
interface, sharing the same logic across Web and Desktop.

![Memory Architecture](/docs/images/memory-architecture.svg)

## Architecture Overview

| Layer   | Name           | Persistence                | Scope                | Status          |
| ------- | -------------- | -------------------------- | -------------------- | --------------- |
| Layer 1 | Auto-Memory    | Cross-session              | Per-user             | **Implemented** |
| Layer 2 | Session Memory | Intra-session              | Current conversation | Planned         |
| Layer 3 | Team Memory    | Cross-session + cross-user | Per-project          | Planned         |

## Storage Architecture

Task sandboxes are per-task (`~/zapvol-sandbox/{taskId}/`), but memory needs cross-conversation persistence. Solution:
**Memory Sandbox** — a persistent instance separate from task sandboxes.

```
~/zapvol-sandbox/
  +-- {taskId-1}/              # Ephemeral: Task sandbox
  +-- {taskId-2}/              # Ephemeral: Task sandbox
  +-- .memory/                 # Persistent: Memory sandbox root
      +-- {userId-A}/          # User A's private memories
      |   +-- MEMORY.md        # Index file (200 lines / 25KB cap)
      |   +-- feedback_testing.md
      |   +-- user_role.md
      |   +-- project_release.md
      +-- team/{projectId}/    # Team shared memories (planned)
```

Memory Sandbox path is resolved via `getMemoryWorkspace(userId)`, using `NodeSandbox`'s workspace parameter to bypass
per-task isolation:

```typescript
const memorySandbox = new NodeSandbox(undefined, getMemoryWorkspace(userId));
await memorySandbox.ensureReady();
```

## File Format

Each memory is a `.md` file with YAML frontmatter, parsed with `gray-matter`:

```markdown
---
name: Testing Preferences
description: Integration tests must use real database, no mocks
type: feedback
---

Integration tests must use real database, no mocks. **Why:** Last quarter mocked tests all passed but prod migration
failed. **How to apply:** Default to real database connections when writing tests.
```

### Four Memory Types

| Type        | Meaning                               | When to Save                           | Example                                              |
| ----------- | ------------------------------------- | -------------------------------------- | ---------------------------------------------------- |
| `user`      | User role, preferences, knowledge     | When learning about the user           | "User is a data scientist, focused on observability" |
| `feedback`  | Corrections/confirmations on approach | When user corrects or approves         | "Don't summarize at end of responses"                |
| `project`   | Project context (not code-derivable)  | When learning project dynamics         | "3/5 merge freeze, mobile release"                   |
| `reference` | External system resource pointers     | When learning about external resources | "Pipeline bugs in Linear INGEST project"             |

**Explicit exclusions:** Code patterns, architecture, file paths (derivable from code), debugging solutions (fix is in
the code), ephemeral task details.

## Module Structure

The memory system is an agent submodule, at the same level as `agent/compaction/`:

```
packages/backend/src/agent/memory/
  index.ts              -- barrel export
  memory-service.ts     -- core CRUD (scan / read / save / delete / loadIndex)
  memory-prompts.ts     -- MEMORY_PARTIAL + MEMORY_TOOL_PROMPT
  memory-extraction.ts  -- background auto-extraction (fire-and-forget)

packages/backend/src/agent/tools/
  memory.tool.ts        -- save_memory + recall_memory tool definitions
```

### MemoryService

Operates through `ISandbox` interface, platform-agnostic:

```typescript
function createMemoryService(deps: { sandbox: ISandbox; log?: Logger }) {
  return {
    scanMemories(): Promise<MemoryHeader[]>,   // glob *.md + read frontmatter
    readMemory(filename): Promise<MemoryFile | null>,
    saveMemory(file: MemoryFile): Promise<{ filename: string }>,
    deleteMemory(filename): Promise<void>,     // shell rm
    loadIndex(): Promise<string>,              // MEMORY.md truncated to 200 lines / 25KB
    rebuildIndex(): Promise<void>,             // rebuild from scanMemories
    formatManifest(headers): string,           // format manifest for prompts
  }
}
```

Filenames are chosen freely by the model (e.g. `user_role.md`, `feedback_no_mocks.md`). Security is handled by Memory
Sandbox path validation.

### Agent Tools

The Agent operates on memories through two dedicated tools, without direct access to the Memory Sandbox filesystem:

#### `save_memory` — Save a Memory

| Parameter     | Type   | Description                                                |
| ------------- | ------ | ---------------------------------------------------------- |
| `filename`    | string | Filename, freely chosen by the model (e.g. `user_role.md`) |
| `name`        | string | Human-readable memory name                                 |
| `description` | string | One-line summary, used for recall matching                 |
| `type`        | enum   | `user` / `feedback` / `project` / `reference`              |
| `content`     | string | Full memory content (markdown)                             |

**When triggered:** User says "remember this", user corrects an approach, or Agent decides information should persist.

```typescript
save_memory({
  filename: "feedback_no_mocks.md",
  name: "Testing Preferences",
  description: "Integration tests must use real database",
  type: "feedback",
  content: "Integration tests must not use mocks.\n**Why:** Last quarter mocks passed but prod migration failed.",
});
// -> { saved: true, filename: "feedback_no_mocks.md", message: "Memory \"Testing Preferences\" saved." }
```

#### `recall_memory` — Recall Memories

| Parameter | Type   | Description     |
| --------- | ------ | --------------- |
| `query`   | string | Search keywords |

**When triggered:** User's request might benefit from past context, preferences, or decisions.

```typescript
recall_memory({ query: "testing" });
// -> { memories: [{ filename, description, content }], message: "Found 2 relevant memories." }
```

Currently uses keyword matching on `name` + `description` fields, returning top 5 results. Upgradeable to LLM sideQuery
or vector similarity.

#### Tool Registration

Both tools are registered as the `"memory"` config group (same pattern as `filesystem` containing 6 tools):

```typescript
// register-core-tools.ts
registerToolConfig(memoryServerConfig);
registerToolNameMappings({
  save_memory: "memory",
  recall_memory: "memory",
});
```

Tools only activate when `context.memorySandbox` is present. When missing, `prompt()` returns an empty string and
`createTools()` returns an empty object — the Agent is completely unaware of the memory system.

## Write Path: Dual-Channel Mutual Exclusion

![Memory Lifecycle](/docs/images/memory-lifecycle.svg)

### Channel A: Explicit Write (save_memory tool)

When the user says "remember this" or the Agent decides to save:

```typescript
save_memory({
  filename: "feedback_testing.md",
  name: "Testing Preferences",
  description: "Integration tests must use real database",
  type: "feedback",
  content: "...",
});
// -> memoryService.saveMemory() -> sandbox.writeFile() + rebuildIndex()
```

### Channel B: Background Auto-Extraction (memory-extraction)

Fires in the `onFinish` callback after each conversation turn, fire-and-forget alongside compaction summary:

```typescript
// task-orchestrator.ts / chat-execution-service.ts / agent-handler.ts
defer(
  extractMemories({
    messages, // Full message history
    memorySandbox, // Memory Sandbox
    createModel, // Model factory
    compactionModelId, // Lightweight model (haiku)
    log,
  }),
);
```

**Extraction flow:**

1. **Mutual exclusion check** — Scan assistant message parts; if `save_memory` was called, skip
2. **Extract recent conversation** — Last 2 user+assistant message pairs, text only
3. **Read existing manifest** — `scanMemories()` + `formatManifest()` to avoid duplicates
4. **`aiGenerateStructured`** — Lightweight model + Zod schema extracts structured memory candidates
5. **Save each candidate** — `memoryService.saveMemory()` writes files + rebuilds index

**Extraction rules (injected into lightweight model prompt):**

- Only extract from conversation text, no code verification
- Each type has specific judgment criteria
- Exclude code-derivable, ephemeral, and already-existing memories
- Empty array output means nothing to save

## Read Path

### Startup: MEMORY.md Index Injection

Before each agent execution, `memoryService.loadIndex()` reads MEMORY.md (truncated to 200 lines / 25KB), injected into
the system prompt via `promptRegistry.resolve({ memory })`:

```
[System Prompt]
  ...
  ## User Memory
  The following is an index of persistent memories...
  - [Testing Preferences](feedback_testing.md) -- Integration tests must use real database
  - [User Role](user_role.md) -- Backend developer, primarily uses Go
  ...
```

The `MEMORY_PARTIAL` template includes behavioral instructions: verify stale memories, trust current facts over memory
conflicts, don't recite memory content verbatim.

### Runtime: recall_memory Tool

The Agent actively calls `recall_memory` to search keyword-matched memories:

```typescript
recall_memory({ query: "testing" });
// -> scanMemories() -> keyword match name + description -> read top 5 full content
```

Currently keyword matching (Phase 2). Upgradeable to LLM sideQuery selection or vector similarity.

## Execution Path Injection

All three entry points (Server Task / Server Chat / Desktop) follow the same pattern:

```
[1] Create task sandbox (per-task)
[2] Create memory sandbox (per-user, persistent)
[3] loadIndex() -> read MEMORY.md
[4] Set context.memorySandbox (for memory tools)
[5] runAgentStream({ memory: memoryIndex }) (inject into system prompt)
[6] onFinish -> defer(extractMemories(...)) (background auto-extraction)
```

| Entry Point | File                        | Fire-and-forget Method        |
| ----------- | --------------------------- | ----------------------------- |
| Server Task | `task-orchestrator.ts`      | `defer(extractMemories(...))` |
| Server Chat | `chat-execution-service.ts` | `void extractMemories(...)`   |
| Desktop     | `agent-handler.ts`          | `void extractMemories(...)`   |

## Security Considerations

| Threat                       | Protection                                                             |
| ---------------------------- | ---------------------------------------------------------------------- |
| Path traversal               | Memory Sandbox `resolvePath` restricts access scope                    |
| Cross-user access            | Memory Sandbox isolated by userId, Agent accesses indirectly via tools |
| Memory bloat                 | 200 file cap, 200-line / 25KB index limit, 30-line frontmatter scan    |
| Task sandbox escalation      | Agent cannot directly access Memory Sandbox, only through memory tools |
| Secret leakage (team memory) | Pre-write regex scanning (future)                                      |

## Design Principles

1. **Files are memory** — `.md` + YAML frontmatter: human-readable, Agent-operable, grep-searchable
2. **Exclusion rules matter more than inclusion rules** — Preventing memory bloat requires clearly defining "what NOT to
   store"
3. **Dual-channel mutual exclusion** — Explicit writes and auto-extraction don't happen simultaneously, preventing
   duplicates
4. **Trust but verify** — Memories go stale; verify current state before recommending based on memory
5. **Sandbox is a natural persistence layer** — Complete `ISandbox` file operation interface, no additional storage
   infrastructure needed
6. **Model-controlled naming** — Filenames chosen by the model, security handled by sandbox path validation
