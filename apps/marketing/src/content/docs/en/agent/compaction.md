---
title: Context Compaction
description:
  Compaction and prompt cache are two independent levers on the same axis — the objective minimizes the sum of both
  costs. Operations are organized along a three-axis grid (object, stage, action); LLM calls only appear on background
  precompute paths, the hot path is all O(1) substitution. Compaction position persists as a meta-role message
  (compact_boundary) inline in the message stream — cross-round derivation is one reverse scan to the latest boundary.
lang: en
order: 9
---

## Design Principle: Eager Compute, Lazy Apply

> **Every piece of information injected into the prompt must influence the next decision.**

Compression = information loss. "Recent information is more valuable; don't compress unless necessary" is the skeleton:

- **Tool compaction**: `onToolCallFinish` precompacts when a tool returns (cheap-model LLM call hidden in the
  tool-execute gap) → writes to `pendingByCallId`. **Raw stays in messages; not in prefix.** Phase 1.5 promote on
  `currentTokens > stop` incrementally upgrades pending entries in insertion order (oldest first) into `appliedByCallId`
  (offloading raw at that moment); stops at `currentTokens <= stop` — preserving the most recent raw.
- **Turn compaction**: at turn end, `onFinish` generates a structured `RunSummary` (results / fileChanges / facts /
  keyDecisions) written to DB `task_message.compaction`. **No raw is offloaded to sandbox.** Turn compaction is a
  denoising mechanism (LLM attention quality > information completeness); the summary is the LLM's sole window, raw
  data's home is DB `task_message` (operator/debug path, not agent path).
- **Tool raw storage abstraction**: `ToolDataStore { write, read }` interface (default sandbox impl, swappable to DB /
  R2 / in-memory). `write` is invoked at promote / Phase 3 lazy compact / Phase 5 drop.

The historical `Compaction.offloadPath` field and `offloadToSandbox` (`conversation_history/{taskId}.md`) have been
removed. The 6 LLM-review scenarios (passive prefix reading / active fact reference / convention continuity / cross-turn
continuity / error reflection / avoiding repetition) are all covered by the summary's structured fields; the LLM does
not need to `read_file` a 50K raw turn (which would blow the budget on retrieval).

## Why Compaction

A 20-step agent run with file reads, grep, and code execution routinely reaches 100K+ tokens. Letting it grow blows the
model's context window; aggressive compaction breaks the LLM's prompt cache, raising token cost instead of lowering it.

Compaction and prompt cache are two independent levers on the same axis. The objective function is the sum of both costs
minimized — not the extremum of either.

- Compaction shrinks prompt size, always applied, constrained by information loss.
- Cache reuses an already-sent prefix at read price, applied conditionally, constrained by 5-minute TTL and the 1.25×
  input write premium.

Anthropic Sonnet 4.6 pricing (2026): input $3.00/M, cache_write $3.75/M, cache_read $0.30/M. Break-even
`3N = 3.75 + 0.3(N-1)` solves to N ≈ 1.28 — a prefix must be read ≥ 2 times to net positive.

All compaction logic lives in `@zapvol/backend/src/agent/compaction/`: 16 ts files, around 3300 LOC.

---

## Overall Execution Model

The most common confusion: does R\_{n+1} startup first "restore" the previous round's compaction state, then decide on
new compaction? **No.** It "rebuilds the prefix" in one pass — each round startup assembles the current prefix shape
from persisted artifacts, and only appends new compaction if the estimate exceeds trigger.

![Multi-round compaction lifecycle — three persistence artifacts across rounds](/docs/images/agent-compaction-multi-round.svg)

### Roles — who produces, who consumes

The compaction system is a classic **producer / consumer collaboration**: multiple roles produce persisted artifacts
(toolMap / boundary / compactionMap / metadata) at different moments, to be consumed at the next round startup. The
table below lays out each role's "reads + writes" — the data flow emerges naturally.

| Role                         | Type                      | When                          | Reads (consumes)                                                                                                                             | Writes (produces)                                                                                                                               |
| ---------------------------- | ------------------------- | ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `onToolCallFinish`           | **producer**              | Each tool completion          | `toolMap` (self-check to avoid re-compacting)                                                                                                | In-memory `toolMap` (dedupe SUPERSEDED placeholder + per-tool LLM precompact) + sandbox `{toolCallId}.json` raw backup                          |
| `stepRunner.apply`           | **producer + consumer**   | Before each LLM call          | In-memory `toolMap` (replay historical tool-compact/drop) + `replacements` pool (produced by buildLoopInput) + messages for token estimation | In-memory `toolMap` (Phase 3 Compact + Phase 5 Drop) + `activatedExtraRounds` counter (Phase 4 Round replace)                                   |
| `buildLoopInput`             | **pure consumer**         | Once per round startup        | DB `messages` (with boundaries) + DB `compactionMap` + `checkpoint` (`lastStepTotalTokens` + `inProgressRound` + `lastRoundToolMap`)         | (Writes no persisted state) — only produces `modelMessages` + `replacements` pool + `setupDecisions` for finalization                           |
| `finalizeRound` / `onFinish` | **producer**              | After stream drain each round | `captureCheckpoint()` snapshot (with stepRunner's in-memory state)                                                                           | DB `task.metadata.{lastStepTotalTokens, inProgressRound, lastRoundToolMap}` + DB `compact_boundary` meta msg + enqueue `compaction.summary` job |
| `summarizeRound`             | **producer** (background) | 5-30s after each round end    | Round messages + sandbox tool data                                                                                                           | DB `assistant_message.compression` (`MessageCompaction`) + sandbox `{taskId}.md` complete round dump                                            |

**Key observations**:

- **`buildLoopInput` is a pure consumer** — it **writes no persisted state**, just reads DB + checkpoint and decides
  each completed round's prefix shape (round summary / tool compact / raw / dropped). This is the essence of "rebuild
  prefix": assemble persisted artifacts, don't write new state
- **`stepRunner.apply` plays both producer + consumer roles** — replay historical decisions (consume toolMap /
  replacements) + add new tool compact / round replace / drop if needed (produce to in-memory toolMap). **All step-time
  decisions write to memory**, serialized to DB by `finalizeRound` at round end
- **`onToolCallFinish` runs on hot path** but only writes in-memory toolMap, **never directly hits DB** — this is the
  key to "zero critical-path DB IO" for within-round compaction
- **`summarizeRound` is an async producer**, artifacts appear in DB 5-30s later. At R\_{n+1} startup it may be ready or
  not — Path A handles this race

### Three time scales

Ordered by trigger frequency, higher-frequency layers do lighter work:

| Scale                         | Entry              | Frequency                     | Decision scope                                                           |
| ----------------------------- | ------------------ | ----------------------------- | ------------------------------------------------------------------------ |
| **Cross-tool** (call-level)   | `onToolCallFinish` | Each tool completion, M times | dedupe + per-tool LLM precompact                                         |
| **Cross-step** (loop-level)   | `stepRunner.apply` | N times before each LLM call  | Replay historical + add compact / round replace / drop / throw if needed |
| **Cross-round** (round-level) | `buildLoopInput`   | Once at R\_{n+1} startup      | Prefix shape for each completed round (whole-round decisions)            |

**Two extra layers** (not on hot path, but produce critical persisted artifacts):

| Layer                           | Entry                                         | Trigger                                                        |
| ------------------------------- | --------------------------------------------- | -------------------------------------------------------------- |
| **Round-end persistence**       | `finalizeRound` (called by stream `onFinish`) | After stream drain each round, serialize in-memory state to DB |
| **Background async generation** | `summarizeRound` (jobQueue enqueue)           | 5-30s LLM call after each round end                            |

The three-axis grid (next section) answers "how to degrade within a single step"; this section answers "how data flows
across rounds". They are complementary.

### Four data states (by lifetime)

Different states use different lifetime management — clean separation between within-round vs cross-round
responsibilities:

| Data                 | Location                           | Lifetime                             | Written by                                         | Read by                                 |
| -------------------- | ---------------------------------- | ------------------------------------ | -------------------------------------------------- | --------------------------------------- |
| `messages`           | DB `task_message`                  | **Append-only, raw never rewritten** | `upsertAssistantMessage` / `appendCompactBoundary` | `buildLoopInput.splitRoundsAndTail`     |
| `compactionMap`      | DB `assistant_message.compression` | **Append, async-filled**             | Background `summarizeRound` (5-30s)                | `buildLoopInput.applyCompressionPolicy` |
| `task.metadata`      | DB `task` row                      | **Overwrite per round**              | `finalizeRound`                                    | `loadCompactionCheckpoint`              |
| `stepRunner.toolMap` | Memory (closure)                   | **Lives and dies within a round**    | `onToolCallFinish` / `compactTools` / `dropTools`  | `stepRunner.apply` Phase R replay       |

**Key insights**:

- Cross-round flow **uses no in-memory object**. The in-memory toolMap at R_n's end is GC'd when the round closes —
  **there is no in-memory state to "restore"**
- Cross-round information flows entirely through DB persistence artifacts: `messages` + boundary, `compactionMap`,
  `task.metadata` — three layers
- `task.metadata.lastRoundToolMap` (Path A) is the third-layer extension — serializes the previous round's toolMap into
  metadata as a RoundSummary race fallback

### Rebuild vs Restore — two boundary-crossing semantics

There are two semantics for crossing boundaries — the core distinction is **whether round summary can take over tool
compact**:

| Scenario                                    | Persisted vs in-memory                                                                                                                                                                                                                                           | Semantics                           | Term      |
| ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------- | --------- |
| **HITL pause / resume** (within same round) | **Fully aligned** — toolMap before pause is serialized to `inProgressRound.toolCompactions`; resume rebuilds byte-identically, prefix byte stream matches pre-pause → cache hits                                                                                 | **Full restore**                    | "restore" |
| **Cross-round R*n → R*{n+1}**               | **Mostly aligned + one possible replacement** — R*n's end toolMap is written to `lastRoundToolMap`; at R*{n+1} startup, round summary may or may not be ready (background async) — if ready, takes over the whole round; if not, tool compact continues to apply | **Rebuild with possible carryover** | "rebuild" |

**Core difference**:

- **HITL case**: R_n hasn't ended, `summarizeRound(R_n)` hasn't been enqueued → round summary cannot be ready → what's
  persisted is what gets resumed → **full restore**
- **Cross-round case**: R*n has ended, `summarizeRound(R_n)` has been running in background for 5-30s, may or may not be
  ready at R*{n+1} startup → if ready, R_n goes through round summary (whole round replaceed); if not, goes through tool
  compact (inheriting previous round's toolMap) → **rebuild with the possibility of round summary replacing tool
  compact**

**Both persistence fields share the same data shape**:

| Field                                            | Written when                               | Content                             |
| ------------------------------------------------ | ------------------------------------------ | ----------------------------------- |
| `task.metadata.inProgressRound.toolCompactions`  | HITL pause                                 | Current round's toolMap serialized  |
| `task.metadata.lastRoundToolMap.toolCompactions` | Round natural complete + toolMap non-empty | Previous round's toolMap serialized |

The two fields' `toolCompactions` have **identical data shape** (both `Record<toolCallId, ToolUIPart>`); only the field
name + semantics differ:

- `inProgressRound` has an extra `activatedExtraRounds` (count of replacements already activated), no `assistantId`
  (same round)
- `lastRoundToolMap` has an extra `assistantId` (points to previous round's A_n), no `activatedExtraRounds` (new round's
  replacements pool is fresh)

`createStepRunner` seed priority handles both cases: `inProgressRound` (HITL, highest) > `lastRoundToolMap` (cross-round
when round summary not ready) > `undefined`.

### Cross-round unified mental model — rebuild

Each R\_{n+1} startup `buildLoopInput` does NOT "restore the previous round's compaction state machine". It does 5
steps:

```
Step 1 · Load three DB artifacts
   messages         ← DB (with all boundary markers)
   compactionMap    ← DB (RoundSummary per assistant, may be missing)
   checkpoint = {
     lastStepTotalTokens,    // last step's measurement (includes system + tools)
     inProgressRound?,        // only present during HITL pause
     lastRoundToolMap?,       // previous round&apos;s tool compact toolMap (if round summary not ready)
   }
   ↓
Step 2 · Determine which artifacts are "active"
   findLastBoundary(messages)  →  which rounds are summary / dropped
   effectiveLastRoundToolMap =
      round summary(R_n) already ready → undefined (discard)
      round summary(R_n) not yet ready → lastRoundToolMap
   ↓
Step 3 · First buildResult (based on initial status + apply toolMap)
   For each round, determine prefix shape by data source (see table below)
   ↓
Step 4 · Estimate inputTokens (dual-track max)
   inputTokens = max(
     estimateTokens(modelMessages),                  // current prefix shape
     lastStepTotalTokens + estimateTokens(tail)      // floor on system + tools overhead
   )
   ↓
Step 5 · Still over trigger? Then append "new compaction"
   if inputTokens > trigger:
     applyCompressionPolicy → convert more raw rounds to summary / dropped (oldest-first)
     re-build
```

"Rebuild" (Steps 1-3) is a free pure-memory operation. "New compaction" (Step 5) only triggers when over trigger — and
only changes round-level status (no LLM call; round-summary/dropped just consult compactionMap).

### Same-round three-source decision

For each **completed** round, prefix shape is determined by data-source availability. **Carriers are mutually
exclusive** (the same round cannot have tool compact + round summary both applied):

| Data availability                                                                             | Prefix shape                                              | When                                                                   |
| --------------------------------------------------------------------------------------------- | --------------------------------------------------------- | ---------------------------------------------------------------------- |
| boundary marker = `"dropped"`                                                                 | **Round dropped entirely**                                | Historical Phase 2 decision, or oldest round evicted                   |
| boundary marker = `"summary"` + `compactionMap` has entry                                     | **Round summary** (whole A replaced by RoundSummary text) | Historical Phase 1 decision                                            |
| no boundary + `compactionMap` has entry (R_n background ready)                                | **Round summary** (decided in this round's Phase 1)       | R_n only, race A scenario                                              |
| no boundary + `compactionMap` missing (R_n background not ready) + `lastRoundToolMap` present | **Tool compact** (toolMap applied to A.parts)             | R_n only, **Path A race B/C fallback**                                 |
| Nothing                                                                                       | **raw**                                                   | R_n has no large tools, or older round has neither summary nor toolMap |

**`lastRoundToolMap` can only match R_n (the most recent round)**: each round's finalizeRound overwrites the previous
round's entry with its own toolMap, so at most 1 round accumulates. All rounds before R_n can only be round summary /
dropped / raw — no tool compact.

### Within-round unified pattern — cross-step follows the same "replay + new compact"

`stepRunner.apply` is called per step within a round, with a pattern symmetric to cross-round startup:

```
Per step:
  1. Replay historical decisions  (apply all toolMap writes, apply all activated replacements)
  2. Estimate current step token usage
  3. Over trigger? Then append new compaction:
       Phase 3 Compact  compress large tools in uiPending (per-tool LLM)
       Phase 4 Round replace  activate more from replacements pool
       Phase 5 Drop  placeholder replacement
       Phase 6 Throw  throw
```

"Replay + new compact" is the unified pattern of the compaction system — both cross-round and cross-step follow this
rhythm, only differing in data source (DB vs memory) and decision scope (round shape vs uiPending tool).

---

## Mental Model — (object, stage, action) three-axis grid

Compaction actions live on three axes: **what object** (user / tool / round / context) × **what stage** (precompute /
setup-time / step-time / last-resort) × **what action** (offload / dedupe / compact / drop / replace / throw). Each
operation lands in one grid cell, with a 1-to-1 code mapping.

![Compaction three-axis grid](/docs/images/agent-compaction-ladder.svg)

| object \\ stage | precompute (background)              | setup-time (round entry) | step-time (reactive per-step)             | last-resort (exhaustion fallback) |
| --------------- | ------------------------------------ | ------------------------ | ----------------------------------------- | --------------------------------- |
| **user**        | —                                    | offload-tail             | —                                         | —                                 |
| **tool**        | dedupe + LLM precompact              | —                        | compact + restore                         | drop (placeholder)                |
| **round**       | summarize (LLM + heuristic fallback) | apply (replace)          | activate-replacements + degrade-protected | —                                 |
| **context**     | —                                    | —                        | —                                         | throw (ContextLengthError)        |

### Cell-by-cell

| Cell                                                                               | Trigger site                      | Operation                                                                                                                                                                     | LLM              | State layer                                                   |
| ---------------------------------------------------------------------------------- | --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- | ------------------------------------------------------------- |
| **user / setup-time / offload-tail** (`user-input/offload-tail.ts`)                | `buildLoopInput` pre-flight       | Intercept oversized text part → sandbox file, placeholder substitution                                                                                                        | No               | Sandbox                                                       |
| **tool / precompute / dedupe** (`tool/precompact.ts:dedupeByResourceKey`)          | `onToolCallFinish` entry          | Tool declares `resourceKey`; same-key older entries' `output` is replaced with `SUPERSEDED_PLACEHOLDER`. **Zero information loss**.                                           | No               | In-memory toolMap                                             |
| **tool / precompute / LLM precompact** (`tool/precompact.ts:createPrecompactHook`) | `onToolCallFinish` (after dedupe) | Single tool > `TOOL_PRECOMPACT_THRESHOLD` → call tool's own compactor hook (cheap model)                                                                                      | Yes (bg)         | In-memory toolMap + sandbox raw backup                        |
| **tool / step-time / compact** (`tool/compact.ts:compactTools`)                    | `stepRunner.apply` Phase 3        | MCP / un-precompacted tool gets in-step compaction (fallback for the precompact hook)                                                                                         | Yes              | In-memory toolMap                                             |
| **tool / step-time / restore** (`tool/restore.ts:restoreFromMap`)                  | `stepRunner.apply` Phase 1 replay | Re-apply prior compact state onto AI SDK's per-step reset of stepMessages (cross-step byte identity)                                                                          | No               | In-memory toolMap                                             |
| **tool / last-resort / drop** (`tool/drop.ts:dropTools`)                           | `stepRunner.apply` Phase 5        | Replace oldest tool with fixed placeholder ToolPart (sandbox still readable)                                                                                                  | No               | In-memory toolMap                                             |
| **round / precompute / summarize** (`round/summarize.ts:summarizeRound`)           | Round-end background job          | LLM produces structured summary `{ results, fileChanges, facts, keyDecisions }`; **falls back to deterministic heuristic when both LLMs fail**                                | Yes (bg)         | DB `MessageCompaction`                                        |
| **round / setup-time / apply** (`round/apply.ts:replaceRounds`)                    | Inside `buildLoopInput`           | Replace selected rounds' assistant message with the precomputed RoundSummary (raw user kept)                                                                                  | No               | `setupDecisions` + boundary                                   |
| **round / step-time / activate** (`round/activate.ts:activateMoreReplacements`)    | `stepRunner.apply` Phase 4        | Primary release: activate non-protected rounds (`[0, protectedStart)`)                                                                                                        | No (precomputed) | `activatedReplacements` + accumulated into `compact_boundary` |
| **round / step-time / degrade-protected** (same)                                   | `stepRunner.apply` Phase 4.5      | K_RECENT downgrade, two levels: **soft warning** (> stop && ≤ trigger: inject reminder only, once per round) / **hard degrade** (> trigger: replace K_RECENT-protected round) | No               | Same + one-shot reminder                                      |
| **context / last-resort / throw** (`runner.ts`)                                    | `stepRunner.apply` Phase 6        | All degradation exhausted, throw `ContextLengthError` to main loop (switch larger window or abort)                                                                            | —                | Main loop handles                                             |

### Design principles

- **LLM-calling cells concentrate in precompute** (tool LLM precompact + round summarize) — all background paths, no
  hot-path blocking. Step-time tool/compact is a fallback path (for MCP / unregistered precompact tools) and also calls
  LLM but rarely.
- **dedupe precedes precompact**: same-key older entry replaced with a fixed placeholder is zero-loss and far cheaper
  than an LLM summary of a read already superseded.
- **round replace never destroys data**: the replaced assistant message has a full sandbox dump (`{taskId}.md`); the
  summary carries `offloadPath` for `read_file` recovery. Drop is the same — placeholder text embeds the read_file path.
- **K_RECENT is a soft priority**: `PROTECTED_RECENT_ROUNDS=1` shields the most recent closed round, but under budget
  pressure the soft → hard two-level escalation avoids breaking the recent context prematurely.
- **summarize never returns null**: when both LLM attempts fail, the deterministic heuristic fallback fires,
  guaranteeing `MessageCompaction.summaryTokens` is always populated. The round-replace path can't collapse just because
  the compaction LLM is down.

### Runtime phase ordering (inside `stepRunner.apply`)

The three-axis grid classifies operations; at runtime the stepRunner threads them in a fixed order, Phase 0..6:

```
Phase 0    Fast path    No replay state + under budget → pass raw
Phase 1    Replay       restoreFromMap + replaceRounds (historical decisions)
Phase 2    Budget       current_step_input vs trigger
Phase 3    Compact      tool/compact.ts:compactTools
Phase 4    Replace         round/activate.ts:activateMoreReplacements (primary-release area)
Phase 4.5  Degrade      K_RECENT soft warning / hard degrade
Phase 5    Drop         tool/drop.ts:dropTools
Phase 6    Throw        ContextLengthError
```

This covers only step-time reactive degradation. **Long-conversation overflow has an additional setup-time round drop**,
operating at round granularity rather than single tool — see the next section.

---

## Long-Conversation Fallback — Setup-Time Round Drop

The three-axis grid is the step-time degradation path, scoped to **R_n's interior**. Cross-round accumulation (50+
rounds in a conversation, all already summarized but still taking too many tokens) is handled by `buildLoopInput` via a
two-phase compression:

```
applyCompressionPolicy(if inputTokens > trigger):
   ├── Phase 1: raw → summary oldest-first (hysteresis down to stop)
   └── Phase 2: still > trigger → summary → dropped oldest-first
                (floor is trigger, not stop)
```

Each summary round is roughly 3K tokens. With a 200K window and `trigger=137K`, around 45 summary rounds fit; once the
conversation reaches roughly the 50th round, Phase 1 cannot bring inputTokens below trigger even after summarizing every
round → Phase 2 kicks in and converts the oldest summaries to dropped.

A `dropped` round produces 0 UIMessage in `buildResult`; the prefix removes it entirely. **Data is not lost** —
`RoundSummary.offloadPath` points to a complete round dump in sandbox (`{OFFLOAD_DIR_ROUND}/{taskId}.md`), and the agent
can retrieve it via `read_file`.

Dropped and summarized partitioning is recorded in a `compact_boundary` meta-role message inline in the message stream
(see [Compaction Position — boundary marker](#compaction-position--boundary-marker)). At the next round's start,
`buildLoopInput` scans backward once via `findLastBoundary(messages)` to obtain the current full partition, then derives
initial state by direct `assistantId → status` lookup.

Why isn't there a corresponding round-drop at step time? stepRunner's main job is handling R_n's interior accumulation
(new tool output), which Phase 5 drop covers. The "too many old summaries" scenario is cross-round accumulation,
naturally handled by setup-time Phase 2 at the next round's start — step-time doesn't duplicate round-level drop logic.

---

## Tool dedupe — Resource Dedup (Later Call Supersedes Earlier)

Within the tool dimension, dedupe is the **zero-loss** tier — tools self-declare a `resourceKey`, enabling "later call
on the same resource fully supersedes earlier".

![Tool dedupe before / after](/docs/images/agent-compaction-cd-dedup.svg)

### Scenario

A very common pattern in agent ReAct loops:

```
step 3:  read_file("auth.ts") → 5 KB raw
step 7:  edit_file modified auth.ts
step 10: read_file("auth.ts") → 5 KB raw (new version)
```

The step-3 read result is fully obsolete, yet still occupies 5 KB and may mislead the LLM into using the old version.
**dedupe, on completion of step 10, immediately replaces the step-3 entry with a placeholder** (~50 bytes, **~99%
savings**), with zero information loss — the old version was completely superseded by the new one anyway.

Compared to LLM precompact (5 KB → 1.5 KB ≈ 70% savings), **dedupe saves ~10× more, calls no LLM**, and is an O(1)
substitution.

### Tools declare resourceKey

The `ServerToolConfig.resourceKey` hook dispatches by `toolName` and declares each tool's resource identifier:

```ts
// filesystem.tool.ts
resourceKey: (toolName, input) => {
  if (toolName === "read_file") {
    const { path, offset = 0, limit = 500 } = input;
    return `file:${path}:${offset}-${limit}`;  // offset/limit affect output, must be in key
  }
  if (toolName === "ls") {
    const { path, recursive = false } = input;
    return `ls:${path}:${recursive ? "R" : ""}`;
  }
  if (toolName === "glob") {
    const { pattern, maxResults = 1000 } = input;
    return `glob:${pattern}:${maxResults}`;
  }
  return null;  // write_file / edit_file / grep: not participating
},
```

**Key design rule**: include every field that affects the output (line range, recursive flag, maxResults, etc.).
Different keys are treated as different resources, each deduped independently.

### Which tools participate / don't

| Class           | Tool                      | dedupe participates | Reason                                                                                                                  |
| --------------- | ------------------------- | ------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Idempotent read | read_file / ls / glob     | ✓                   | Same input on later call fully supersedes earlier                                                                       |
| Query           | grep / web_search         | ✗                   | Results may change as files mutate or web content updates; often subject to maxMatches truncation                       |
| Write op        | write_file / edit_file    | ✗                   | Has side effects, must never be "superseded"                                                                            |
| Command         | shell                     | ✗                   | Side effects + state varies every time                                                                                  |
| Interaction     | askUserQuestion / confirm | ✗                   | Each call is a new interaction                                                                                          |
| Delegation      | task (subagent)           | ✗                   | Each task is different                                                                                                  |
| MCP             | (depends on server)       | ✗ (default)         | Server doesn't implement `resourceKey` → skipped; DynamicToolUIPart type naturally skipped during the supersession scan |

### Trigger flow

```
tool execute returns → onToolCallFinish entry:

  ① dedupe — resource dedup (BEFORE the new tool enters toolMap)
     newKey = config.resourceKey(toolName, input)
     if newKey === null → skip dedupe
     else scan toolMap.entries():
        for each (oldId, oldPart):
           already-superseded placeholder → skip (idempotent)
           non-`tool-*` type → skip (dynamic-tool and other dynamic forms)
           oldKey = resourceKeyOf(oldTool, oldPart.input)
           if oldKey === newKey:
              toolMap.set(oldId, { ...oldPart, output: SUPERSEDED_PLACEHOLDER })

  ② precompact — LLM compression of the current tool (existing path)
     if tokens >= TOOL_PRECOMPACT_THRESHOLD → compactor LLM → toolMap.set(thisId, ...)
```

dedupe handles **historic entries** (placeholder-ing other toolCallIds); precompact handles **the current tool**
(whether this toolCallId itself needs compression). They run serially as independent decisions.

### Placeholder shape

```ts
SUPERSEDED_PLACEHOLDER = {
  superseded: true,
  text: "[Superseded by a later call with the same target. See the most recent call below.]",
};
```

Replaces the ToolUIPart's `output` field, **preserving input** — the LLM still sees that it once queried this resource
(`{ path: "auth.ts" }` remains visible), preventing wasteful re-reads.

### Interplay with other mechanisms

| Mechanism                     | Relationship                                                                                                                                                                      |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Phase R replay                | **No change** — `restoreFromMap` applies the toolMap; if an entry is a placeholder, the prefix shows the placeholder. Effect propagates naturally.                                |
| HITL pause / resume           | Placeholder entries are serialized the same way as raw entries via `task.metadata.inProgressRound.toolCompactions` and restored on resume.                                        |
| round replace primary release | No conflict — at round end the whole round replaces into a RoundSummary and dedupe's transient state vanishes; the compaction LLM sees the `superseded` flag and skips that tool. |
| Compaction boundary           | **Unrelated** — dedupe mutates the in-memory toolMap; it does not write into boundary metadata. Boundaries record only round-level compaction.                                    |

### Performance

- toolMap scan: O(N), N = single round's total tool calls, < 50 in practice, < 1 ms
- `resourceKey` hook is pure computation, no LLM, no IO
- No reverse index needed

### Configuration

`@zapvol/backend/src/agent/compaction/config.ts` defines `SUPERSEDED_PLACEHOLDER` as the only dedupe-related constant.
There's no dedupe threshold — it's a semantic decision based on `resourceKey`, independent of token volume.

---

## Round / Loop / Step Terminology

Compaction spans two abstraction layers. Fix the terminology first:

| Layer         | Term                        | Meaning                                                       | Lifetime           | Owner                  |
| ------------- | --------------------------- | ------------------------------------------------------------- | ------------------ | ---------------------- |
| Conversation  | round                       | A `(user, assistant)` message pair persisted in DB            | Persistent         | This system            |
| Execution     | (one `agent.stream()` call) | One ReAct invocation producing one round's assistant response | A single call      | AI SDK `ToolLoopAgent` |
| Sub-iteration | step                        | One LLM call plus its tool invocations within a call          | One LLM round-trip | AI SDK internals       |

A round corresponds to N `agent.stream()` calls — HITL pause/resume splits one round across multiple invocations; see
[HITL handling](#hitl-handling). A single `agent.stream()` invocation contains M AI SDK steps.

---

## Budget

Budget uses an explicit "survive N steps without re-triggering" parameterization:

```ts
W_eff   = contextWindow - W_system - W_tools - OUTPUT_RESERVED_TOKENS
BUFFER  = STEP_BUFFER_COUNT × POST_PRECOMPACT_TOOL_CAP
        = 5 × 8000 = 40K
trigger = W_eff - BUFFER
stop    = trigger - BUFFER
```

| Window                            | W_eff | trigger | stop | Utilization |
| --------------------------------- | ----- | ------- | ---- | ----------- |
| 200K (Sonnet 4.6 / Opus 4.7)      | 177K  | 137K    | 97K  | 69%         |
| 1M (Sonnet 4.6 [1M] / Gemini 2.5) | 977K  | 937K    | 897K | 94%         |

After each trigger, BUFFER leaves a 5 × 8K headroom — the next 5 steps stay below trigger provided each adds no more
than one max-tool output. Changing `STEP_BUFFER_COUNT` or `POST_PRECOMPACT_TOOL_CAP` recalibrates BUFFER automatically.

---

## End-to-End Timing — One Round's Core Nodes

Every node strung into one trace. Shows what is written to memory / sandbox / DB at each moment. The "Four Entry Points"
section below is the code-level zoom-in; this section is the overview.

```mermaid
sequenceDiagram
    actor C as caller · task-orchestrator
    participant R as runAgentLoop
    participant P as buildLoopInput · orchestrator
    participant S as stepRunner
    participant A as agent.stream · AI SDK
    participant F as finalizeRound · task-service
    participant D as DB / sandbox
    participant B as background · summarizeRound

    rect rgba(96, 165, 250, 0.18)
        Note over C,D: ① Round entry
        C->>D: loadAllMessages + compactionMap + task.metadata
        D-->>C: messages (incl. boundary) · checkpoint
        C->>R: runAgentLoop(messages, checkpoint)
        R->>R: seed context.lastStepTotalTokens
        R->>P: buildLoopInput(messages, compactionMap)
        P->>P: splitRoundsAndTail (skip meta role)
        P->>P: offloadHugeUserTexts (offload-tail) · sandbox offload
        P->>P: findLastBoundary · deriveFromBoundary
        P->>P: applyCompressionPolicy (if &gt; trigger)
        P-->>R: modelMessages · replacements · setupDecisions
        R->>R: findLastBoundary (lock prevBoundary)
        R->>S: createStepRunner(deps, inProgressSeed?)
    end

    rect rgba(251, 191, 36, 0.18)
        Note over R,A: ② Step loop · 1..N steps (AI SDK internal)
        R->>A: agent.stream(modelMessages)
        loop each step
            A->>S: prepareStep (before each step)
            S->>S: Phase R replay · toolMap + appliedCount
            S->>S: Phase 2 budget check
            S->>S: compact / round replace · drop / throw (per budget pressure)
            A->>A: LLM call · model response
            A->>S: onToolCallFinish · dedupe + precompact compactor → toolMap
            A->>D: offloadToolData (async raw → sandbox)
            A->>R: onStepFinish · overwrite context.lastStepTotalTokens
        end
        A-->>R: stream drain complete
    end

    rect rgba(52, 211, 153, 0.18)
        Note over R,D: ③ Round end
        R->>R: captureCheckpoint · buildNewBoundary
        R->>F: finalizeRound(aiMessage, newBoundary, inProgressRound)
        F->>D: upsertAssistantMessage → task_message (assistant)
        F->>D: appendCompactBoundary (if newBoundary non-null)
        F->>D: updateTaskMetadata · lastStepTotalTokens + inProgressRound?
        F->>D: update task.isActive · awaitingUserInputAt
    end

    rect rgba(244, 114, 182, 0.18)
        Note over F,B: ④ Background async (only on natural round completion)
        F->>B: enqueue compaction.summary job
        B->>B: compactToolParts (pre-compact internal tool data)
        B->>D: offloadRound → sandbox · OFFLOAD_DIR_ROUND/taskId.md
        B->>D: updateMessageCompaction → assistant.compression
    end
```

### Persistence Summary — What Gets Stored When

In chronological order:

| #    | When                                                                | To                                                             | Content                                                                                        | Lifetime                                                |
| ---- | ------------------------------------------------------------------- | -------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| 1    | Round start offload-tail (user-input)                               | Sandbox `{OFFLOAD_DIR_TOOL}/{taskId}/user-input-{partKey}.txt` | User's oversized text                                                                          | Task lifetime                                           |
| 1.5  | Step dedupe (onToolCallFinish entry)                                | `stepRunner.toolMap` (memory, **mutates existing entry**)      | Older same-resourceKey entry's `output` replaced with SUPERSEDED placeholder (input preserved) | Current runAgentLoop loop                               |
| 2    | Step precompact sync (onToolCallFinish)                             | `stepRunner.toolMap` (memory)                                  | Compacted ToolUIPart                                                                           | Current runAgentLoop loop                               |
| 3    | Step precompact async (onToolCallFinish)                            | Sandbox `{OFFLOAD_DIR_TOOL}/{taskId}/{toolCallId}.json`        | Raw tool input/output                                                                          | Task lifetime                                           |
| 4    | Step replace (stepRunner.apply)                                     | `roundCompaction.appliedCount` (memory)                        | Counter increment                                                                              | Current runAgentLoop loop                               |
| 5    | Step drop (stepRunner.apply)                                        | `stepRunner.toolMap` (memory)                                  | Placeholder ToolPart                                                                           | Current runAgentLoop loop                               |
| 6    | Step onStepFinish                                                   | `context.lastStepTotalTokens` (memory, overwrite)              | Step's measured `usage.totalTokens`                                                            | Current round                                           |
| 7    | Round end upsertAssistantMessage                                    | DB `task_message` (role=assistant)                             | `parts` + `metadata` + `totalUsage`                                                            | Persistent                                              |
| 8    | Round end appendCompactBoundary (if new)                            | DB `task_message` (role=meta)                                  | `CompactBoundaryMetadata` (accumulated rounds[] + triggeredBy + preTokens)                     | Persistent                                              |
| 9    | Round end updateTaskMetadata                                        | DB `task.metadata.lastStepTotalTokens`                         | This round's final measured totalTokens                                                        | Persistent (overwrite per round)                        |
| 10   | Round end updateTaskMetadata (HITL pause)                           | DB `task.metadata.inProgressRound`                             | `toolCompactions` + `activatedExtraRounds`                                                     | Until round completes / cleared                         |
| 10.5 | Round end updateTaskMetadata (natural complete + toolMap non-empty) | DB `task.metadata.lastRoundToolMap`                            | `assistantId` + `toolCompactions` (Path A cross-round tool compact carryover)                  | Until next round's round summary is ready / overwritten |
| 11   | Background offloadRound                                             | Sandbox `{OFFLOAD_DIR_ROUND}/{taskId}.md`                      | Complete round content                                                                         | Task lifetime                                           |
| 12   | Background summarizeRound complete                                  | DB `assistant_message.compression` (jsonb col)                 | `MessageCompaction` (roundSummary + offloadPath + tokens)                                      | Persistent                                              |

### Consumption in the Next Round

How these persisted artifacts are consumed at the next round's start:

| Field                                                            | Consumer                                                              | Usage                                                                                          |
| ---------------------------------------------------------------- | --------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `task_message` role=meta (boundary)                              | `buildLoopInput` → `findLastBoundary`                                 | Derives prefix shape (assistantId → status lookup)                                             |
| `task_message.compression` (per assistant row) → `compactionMap` | `buildLoopInput` → `buildResult`                                      | Use RoundSummary text to replace raw assistant                                                 |
| `task.metadata.lastStepTotalTokens`                              | `runAgentLoop` → seed `context.lastStepTotalTokens`                   | One of two anchors for next round's `inputTokens` estimation (carries system + tools overhead) |
| `task.metadata.inProgressRound`                                  | `createStepRunner` (`inProgressSeed` param, highest priority)         | HITL resume rebuilds toolMap + appliedCount (within-round continuity)                          |
| `task.metadata.lastRoundToolMap`                                 | `buildLoopInput` applies to prefix + `createStepRunner` seed (Path A) | Cross-round tool compact carryover: race fallback when previous round summary isn't ready      |
| Sandbox `{toolCallId}.json` / `{taskId}.md`                      | Agent's own `read_file` tool calls                                    | Recover dropped or summarized originals                                                        |

Note: sandbox files **do not participate in replay** (replay sources are the in-memory toolMap + DB compactionMap). The
sandbox is an "agent-readable" side channel only. All replay data sources live in memory or DB.

---

## Four Entry Points

| Entry              | Trigger               | File                 |
| ------------------ | --------------------- | -------------------- |
| `buildLoopInput`   | Round start, one-shot | `loop-input.ts`      |
| `stepRunner.apply` | Every prepareStep     | `runner.ts`          |
| `onToolCallFinish` | Each tool completion  | `tool-precompact.ts` |
| `summarizeRound`   | Round end, background | `round-summarize.ts` |

### `buildLoopInput` — round start

```
splitRoundsAndTail(messages)
   skips role="meta" boundary messages
   → { rounds: [R_1..R_n-1], tail: [U_n] }
↓
offloadHugeUserTexts(tail, trigger × TAIL_OFFLOAD_RATIO)              // offload-tail
↓
findLastBoundary(messages)                                      // reverse scan once
   → CompactBoundaryMetadata | null
↓
effectiveLastRoundToolMap = checkpoint.lastRoundToolMap (if round summary not ready)
                          | undefined (if compactionMap[assistantId].roundSummary already ready)
↓
buildResult(rounds, deriveFromBoundary, ..., effectiveLastRoundToolMap)  // apply toolMap to matching round's prefix
↓
inputTokens = max(
   estimateTokens(modelMessages),                                       // reflects prefix shape (with toolMap apply)
   lastStepTotalTokens + estimateTokens(tail)                           // floor on system + tools overhead
)
↓
if inputTokens > trigger:
   applyCompressionPolicy
   ├── Phase 1: raw → summary oldest-first (down to stop)
   └── Phase 2: still > trigger → summary → dropped oldest-first
                long-conversation fallback; see "Long-Conversation Fallback"
   ↓
   buildResult re-build (finalStatus + effectiveLastRoundToolMap)

(buildResult internals:
   ├── summary round: [U_raw, A_summary]    (2 UIMessage)
   ├── dropped round: ∅                     (0 UIMessage)
   └── raw round:     [U_raw, A_raw_maybe_with_Ct]  (2 UIMessage)
                      + apply lastRoundToolMap to assistant.parts if assistantId matches
                      + push RoundReplacement to round replacement precompute pool
                      + K_RECENT-protected rounds also pushed (protectedStart marks the boundary))
↓
toModelMessages(uiMessages)
```

R\_{n-1} enters the new round's prefix in tool-compacted shape if `lastRoundToolMap` applies (Path A — race fallback
when its RoundSummary isn't yet ready); otherwise raw. If still over trigger, stepRunner's replace path acts on it
during step time. See [Path A — Cross-round tool compact carryover](#path-a--cross-round-tool-compact-carryover).

### `stepRunner.apply` — per-step

```
Phase 0 fast path
   if !hasReplayState && tokens0 < trigger → pass raw through

Phase 1 Replay (byte-identical reconstruction of previous step's end state)
   ui = toUIMessages(allMessages)
   ui = replaceRounds(ui, replacements, activatedExtraRounds)
   uiPending = restoreFromMap(uiPending, toolMap)              // in-memory Map

Phase 2 Budget
   currentTokens = lastStepTotalTokens + tokens(tail-after-assistant)
   if < trigger → return replayed result

Phase 3 Compact  compactTools
   trigger drives the protection ratio, stop is the hysteresis stop threshold
   oldest-first → planToolPrecompactState → LLM compactor → write toolMap

Phase 4 Round replace primary release
   while appliedCount < protectedStart && tokens > stop:
     tokens -= replacement.tokenReduction
     appliedCount++

Phase 4.5 Degrade K_RECENT downgrade — two levels
   if tokens > stop && applied < replacements.length:
     if tokens <= trigger:    # soft warning: drop tier still has headroom
       addReminder("[Budget tight] ...")  // once per round, in-memory state.softWarningSent prevents repeat
     else:                     # hard degrade: tokens > trigger, actually replace the K_RECENT round
       activateMoreReplacements(maxIndex = replacements.length)
       // no reminder — RunSummary (with offloadPath) is already in the prefix; notifying the model would be redundant meta-narration

Phase 5 Drop  dropTools
   if tokens > trigger:
     drop oldest tool as placeholder, write toolMap

Phase 6 Throw
   if tokens > trigger: throw ContextLengthError(currentTokens, trigger, stop)
```

A `cache.loop_compaction_event` log fires on every round replace / drop trigger. `stepsSinceLastTrigger` is the core
metric for BUFFER sizing — target ≥ 5.

**Soft warning vs hard degrade in Phase 4.5** — round replacement a K_RECENT round is irreversible and shifts the
mid-prefix cache breakpoint (cost ~1.25× the saved tokens). When `currentTokens` is still far from `trigger`, it's not
worth disturbing K_RECENT; let the agent finish naturally or let Phase 5 drop tier handle it (drop loses tool detail
across many rounds; replace loses an entire round — when the choice can be avoided, pick the path with higher
information retention). Only when `> trigger` (entering drop territory) is the K_RECENT round actually replaced.

The soft-warning idempotency lives **only in stepRunner memory** (`state.softWarningSent`); it is **not** persisted
across HITL pause/resume. On resume, if budget is still tight, the warning fires once more — by design: during a HITL
pause the user may have edited messages or added new instructions, so giving the model a fresh budget signal on resume
is the correct decision input (cost: ~60 tokens). Single-step idempotency within a turn is enforced by stepRunnerState
mutation.

### `onToolCallFinish` — per-tool precompact (tool / precompute)

```
Tool execute returns → estimate { input, output } tokens
↓
tokens < TOOL_PRECOMPACT_THRESHOLD (2500) → skip
↓
toolMap.has(toolCallId) → skip (idempotent; HITL resume's seed entries are not re-pressed)
↓
compactors[toolName] missing → skip (MCP or unregistered tool)
↓
offloadToolData (write raw to sandbox)                              // async, bypass
↓
race(compactor LLM, abortSignal)
↓
buildCompactedToolPart → toolMap.set(toolCallId, compactedPart)     // synchronous, hot path
```

The synchronous `toolMap.set` is the Phase R data source; the async `offloadToolData` is only for `read_file` recovery.
Separating the two write paths avoids a race between fire-and-forget sandbox writes and the next step's replay.

### `summarizeRound` — round end, background

```
finalizeRound
   if awaitingHitl: write task.metadata.inProgressRound, skip enqueue
   else: clear inProgressRound, enqueue summarizeRound
↓
summarizeRound (background, never returns null)
   compactToolParts(assistant)              // pre-compact internal tool data
   offloadRound(complete round → sandbox)
   extractSummary(messages)
     ├── tryStructuredWithFallback         // primary + fallback compaction LLM extract RoundSummary
     └── both fail → buildHeuristicSummary  // deterministic heuristic fallback (no LLM)
   write assistant.metadata.MessageCompaction = {
     roundSummary: { results, fileChanges, facts, keyDecisions },
     originalTokens, summaryTokens, offloadPath
   }
```

The next round's `buildLoopInput` reads MessageCompaction from DB and decides whether to convert that round to summary.

**Heuristic fallback** (`buildHeuristicSummary`): fires when both primary and fallback compaction LLMs fail.
Mechanically extracts from the ModelMessage structure:

- `tool-call.toolName` → `results[]` (`Executed N tool calls across M distinct tools: ...`)
- `tool-call.input.path` → `fileChanges[]` (marked `touched (heuristic; details lost)`)
- short text parts → `keyDecisions[]`
- `tool-result.error-text` → `facts[]`

Outputs ~200–400 tokens — far less than raw, quality well below LLM, but guarantees `MessageCompaction.summaryTokens` is
always populated. **This is the resilience guarantee for the round-replace path — when the compaction LLM is fully down,
K_RECENT can still be replaced once breached, avoiding a context-overflow throw.**

---

## State Ownership — Three Layers

Each compaction decision lives at the layer matching its lifetime.

### Cross-step (loop interior, ms scale)

Data source is stepRunner's closure memory.

```ts
toolCompaction.byCallId: Map<toolCallId, ToolPart>
roundCompaction.appliedCount: number
```

Each step's prepareStep receives the AI SDK's raw accumulated view; Phase R reapplies the state above to reconstruct the
previous step's end state, producing a byte-identical prefix.

### Cross-HITL-pause (within same round, seconds to hours)

Data source is `task.metadata.inProgressRound`:

```ts
inProgressRound: {
  toolCompactions: Record<string, CompactedPart>,    // toolMap serialized
  activatedExtraRounds: number,
}
```

`finalizeRound` writes this when `awaitingHitl` is true; round completion clears it. The HITL resume call seeds the new
stepRunner closure from this field.

### Cross-round (minutes to days)

The diagram below puts six R_n artifacts side-by-side along the "produced → persisted → recovered next round" axis —
quickly compare what crosses rounds vs what doesn't:

![R_n compaction → R_{n+1} recovery handoff](/docs/images/agent-compaction-cross-round-handoff.svg)

Data source is DB:

- **`task_message` rows with role="meta" and `compact_boundary` subtype** — the sole authoritative source of compaction
  position; accumulated partition (`rounds[] = { assistantId, status, tokens }`). `findLastBoundary` scans backward once
  to retrieve the full state.
- `assistant_message.metadata.compaction.roundSummary` — round summary canonical record (summary text storage; the
  boundary references it via `assistantId`).
- `task.metadata.lastStepTotalTokens` — token budget estimation anchor (carries `system + tools` overhead).
- `task.metadata.lastRoundToolMap` — **Path A cross-round tool compact carryover**: present when the most recent round's
  RoundSummary is not yet ready; carries the tool-compacted ToolPart map from that round.

`buildLoopInput` performs a single reverse scan for the boundary, then derives round prefix shape directly via
`assistantId → status` lookup. When a round end adds new compaction, `finalizeRound` appends a new accumulating boundary
(see [Compaction Position — boundary marker](#compaction-position--boundary-marker)).

The sandbox holds only raw tool data (`{toolCallId}.json`) and complete round dumps (`{taskId}.md`) for agent
`read_file` recovery. It does not participate in replay. All replay data sources live in memory or DB.

### Path A — Cross-round tool compact carryover

Round end fires `summarizeRound` as an async background job (LLM 5-30s). If the user sends R\_{n+1} immediately after
R_n completes (race condition), R_n's RoundSummary may not be ready at the next round start — the round summary path is
unavailable.

The cost of not carrying state forward is **information loss**:

- R_n's raw tool calls enter the prefix in raw form
- If token usage exceeds trigger and K_RECENT protection is breached → only the drop tier remains
- **The user's most recent instruction / agent's freshly-discovered facts are lost**

`lastRoundToolMap` persists the previous round&apos;s tool compact toolMap to `task.metadata`, and R\_{n+1} startup
applies it at two layers:

1. **`buildLoopInput` prefix construction**: apply toolMap to R_n's assistant.parts → R_n enters the prefix in
   tool-compacted shape (each tool output replaced by its compressed placeholder)
2. **`createStepRunner` seed**: feed the toolMap to stepRunner so step replay also reflects the compacted shape

R\_{n+1}'s one-shot decision (made only inside buildLoopInput, never switched within the round):

```
if compactionMap[R_n].roundSummary ready:
    use round summary (replace whole round with summary), discard toolMap
    → lastRoundToolMap entries' toolCallIds don't exist in the new prefix, auto-invalidated
elif lastRoundToolMap present:
    use tool compact (apply toolMap to R_n.assistant.parts)
    → information quality degrades, not lost
else:
    raw enters the prefix (R_n had no large tools, or no tool compact compaction)
```

**At most 1 round accumulates**: R*{n+1}'s `finalizeRound` overwrites R_n's entry with its own toolMap; if R_n's round
summary is ready at R*{n+1} startup it's cleared (no stale entries retained).

Detailed in `.claude/design/compaction-cross-round-walkthrough.md` §6-§9.

### Cross-round token estimation — dual-track max

Cross-round token estimation formula:

```
inputTokens = max(
  estimateTokens(modelMessages),                          // reflects current prefix shape (toolMap applied)
  lastStepTotalTokens + estimateTokens(tailMsg)           // last-step LLM measurement + new tail estimate
)
```

Neither value alone is sufficient — take the max as a safety floor:

- `estimateTokens(modelMessages)` — Path A fixes the cross-round prefix-shape accuracy (after toolMap apply, messages =
  compacted state = actual LLM input form), but **does not include system prompt + tools schema** (~5-20K)
- `lastStepTotalTokens` — last-step LLM `step.usage.totalTokens` measurement, **includes system + tools**, but reflects
  R_n end's compacted state (not the current prefix)

The old formula `lastStepTotalTokens + estimateTokens(tail)` used alone underestimates cross-round (messages are raw but
the number reflects compacted state, ~30K drift) — this is the root cause of K_RECENT protection being breached by drop
in race B/C (see walkthrough §1.5).

---

## Compaction Position — boundary marker

Compaction position persists as a `role="meta"` message in the `task_message` table, ordered alongside user/assistant
messages by `sequenceNumber`. This is the sole authoritative source of cross-round compaction state, mirroring
claude-code's `compact_boundary` system message design.

### Why meta role, not system

`meta` is zapvol's internal bookkeeping channel, fully decoupled from the LLM concept of "system prompt" — the latter
flows through `ToolLoopAgent.instructions` and never appears as a message. Using `meta` rather than `system` avoids
naming confusion.

### Data shape

```ts
// @zapvol/common — CompactBoundaryMetadata
{
  createdAt: number,
  subtype: "compact_boundary",       // discriminator (other internal markers may add new subtypes)
  rounds: Array<{                    // accumulated partition, oldest to newest
    assistantId: string,             // references MessageCompaction for summary text
    status: "summary" | "dropped",
    originalTokens: number,
    summaryTokens: number,
  }>,
  triggeredBy: "setup" | "round_replace" | "k_recent" | "drop",
  preTokens: number,                 // input tokens at trigger time (observation only)
}
```

`rounds[]` is **accumulative**, not delta — every boundary contains all previously recorded rounds plus this round's
additions. `buildLoopInput` only reads the most recent one; no history merge needed.

### When to write

`finalizeRound` computes `newBoundary` at round end and writes only when this round's compaction state has new rounds
compared to the previous boundary. Predicate:

```
prevCount    = prevBoundary?.rounds.length ?? 0
currentCount = setupDecisions.summarized.length
             + setupDecisions.dropped.length
             + stepRunner.activatedReplacements.length

currentCount > prevCount → repo.appendCompactBoundary(...)
```

Step-time round replace / drop decisions do not immediately write a boundary — they are transient within-round state.
Persistence consolidates at natural round completion or HITL pause.

### Which nodes shape newBoundary

`newBoundary.rounds[]` is assembled from three data sources, oldest to newest:

![How newBoundary is formed from three data sources](/docs/images/agent-compaction-boundary-sources.svg)

```
   prevBoundary.rounds[]            ← Source 1: the previously written boundary
              │
              ▼  Used as the lookup table in deriveFromBoundary
   buildLoopInput:
     deriveFromBoundary → initial roundStatus (boundary's recorded rounds get summary/dropped)
              │
              ▼  Source 2: setup phase appends (if inputTokens > trigger)
     applyCompressionPolicy:
       Phase 1: raw → summary appended (K_RECENT-protected skipped)
       Phase 2: summary → dropped appended (long-conversation fallback)
              │
              ▼  tallyStatus produces
     setupDecisions.{summarized: string[], dropped: string[]}

   (round enters step loop — multiple steps, round summary may activate multiple times)
              │
              ▼  Source 3: step time, appended inside stepRunner
   stepRunner.apply runs repeatedly, within which:
     Phase 4 Round replace: activate non-protected round replacement → appliedCount++
     Phase 4.5 K_RECENT: same (K_RECENT-protected replacements)
              │
              ▼  step loop closes
     stepRunner.activatedReplacements ← [r1, r2, ...]
              │
              ▼  round end
   captureCheckpoint → buildNewBoundary:
     concatenate dropped(setup) + summarized(setup) + activated(step time)
     if currentCount > prevCount → newBoundary
              │
              ▼
   finalizeRound:
     repo.appendCompactBoundary(newBoundary) → DB ← task_message (role=meta)
```

| Source                                  | When produced                                              | Position in newBoundary.rounds[]                   |
| --------------------------------------- | ---------------------------------------------------------- | -------------------------------------------------- |
| 1. `prevBoundary.rounds[]`              | Previous round end                                         | Full prefix (restored via deriveFromBoundary)      |
| 2. `setupDecisions` (Phase 1/2 appends) | This round's `buildLoopInput` entry                        | Appended after 1 (same dropped → summarized order) |
| 3. `stepRunner.activatedReplacements`   | This round's step loop (round replace / k_recent triggers) | Appended after 2                                   |

**Key invariant**: round indices across the three sources are strictly increasing — never roll back. Setup-phase rounds
have indices > prev-boundary rounds (which got handled first); step-time rounds have indices > setup-phase rounds (since
setup already "compressed everything it could", step time only handles K_RECENT-protected ones or further budget
pressure).

At the next round's start, the `newBoundary` written here becomes that round's `prevBoundary` — cycling back to
source 1.

### Boundary ↔ MessageCompaction

```
compact_boundary message (meta)         points to which assistant messages were compacted
   │
   │  rounds[i].assistantId
   ▼
assistant_message.metadata.compaction    summary text storage
   = MessageCompaction
   { roundSummary, originalTokens, summaryTokens, offloadPath }
```

The boundary is the **path**; MessageCompaction is the **content**. They link via `assistantId` without duplication.

### LLM vs UI path split

| Path               | Entry                           | Boundary visibility                                                                                              |
| ------------------ | ------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| Backend agent loop | `repo.loadAllMessages(taskId)`  | Full payload incl. boundary; `splitRoundsAndTail` skips meta role when assembling modelMessages                  |
| API / UI           | `repo.getMessages(taskId, ...)` | SQL `WHERE role != 'meta'` by default; frontend hooks see a clean user/assistant timeline with zero code changes |

Type-layer counterpart: `ZapvolMessage` is the full union (user/assistant/meta); `ZapvolUIMessage` is the AI-SDK
compatible subset (user/assistant only). Every site that crosses an AI-SDK function boundary
(`createUIMessageStream<T>`, `toModelMessages([...])`, etc.) uses `asUIMessages(messages)` for one-shot narrow + cast,
avoiding scattered type assertions.

### Operator view

Plain SQL retrieves the full compaction history of a task:

```sql
SELECT
  sequence_number,
  metadata->>'triggeredBy'                    AS trigger,
  jsonb_array_length(metadata->'rounds')      AS rounds_compacted,
  metadata->>'preTokens'                      AS pre_tokens,
  created_at
FROM task_message
WHERE task_id = '...' AND role = 'meta'
ORDER BY sequence_number;
```

When debugging "why didn't this message appear in the LLM context", the boundary is direct evidence.

---

## Cache Strategy

`applyCacheControl` places breakpoints based on expected reads. Each breakpoint must satisfy N ≥ 2 to be net positive.

| Position                                                  | Expected reads                    | Placement condition                                                                          | Long loop (20 step) | Short loop (2 step) | 1-step round |
| --------------------------------------------------------- | --------------------------------- | -------------------------------------------------------------------------------------------- | ------------------- | ------------------- | ------------ |
| `mid-prefix` (`stablePrefixEnd`)                          | Every step in loop                | `stepIndex >= 1 && extraBreakpointAt >= 0`                                                   | N≈19                | N≈1                 | N=0          |
| `last_user`                                               | Multi-step ReAct reads            | `hasToolUse` (scan messages)                                                                 | N≈19                | N≈1                 | N=0          |
| Double breakpoint (round replace / k_recent trigger step) | Old cache still alive, hit-on-old | `stepIndex >= 1` && both breakpoints valid && `priorExtraBreakpointAt !== extraBreakpointAt` | near-zero cost      | —                   | —            |
| `last_message`                                            | N≈1 borderline negative ROI       | Skipped by default                                                                           | —                   | —                   | —            |

Double breakpoint handles cache breakpoint drift. On the step where round replace / k_recent triggers and
`extraBreakpointAt` moves to a new position, both the old and new positions are marked. The old cache is still alive so
this step still hits the old breakpoint; the new one warms the next step. Markers do not trigger duplicate writes, so
the cost is close to zero. Exact predicate (`applyCacheControl`): `stepIndex >= 1` AND both `extraBreakpointAt` /
`priorExtraBreakpointAt` are valid (≥ 0 numbers) AND they differ — the first step (step 0) or any invalid side skips the
double breakpoint.

---

## HITL Handling

HITL tools (`ask_user_question`, `confirm`, etc.) have no `execute`; the tool stops at `state="input-available"`.
`agent.stream` ends naturally; the task enters `awaitingUserInputAt`. After the user responds,
`chat-service.applyToolOutput` mutates A_n.tool in place, then a fresh `runAgentLoop` invocation runs.

A single round can span multiple `agent.stream()` loops — each HITL pause is a boundary.

```
                 Loop K end: finalizeRound
                          │
              ┌───────────┴───────────┐
              ↓                       ↓
         awaitingHitl=true        awaitingHitl=false
              │                       │
              ↓                       ↓
   write inProgressRound to DB     clear inProgressRound
   skip enqueue round summary      enqueue summarizeRound
              │                       │
   wait for user → new runAgentLoop  next round
              ↓
   Loop K+1 start:
   inProgressRound seeds stepRunner closure
   (toolMap + activatedExtraRounds reconstructed)
```

`splitRoundsAndTail` treats A_n with an `input-available` tool as a complete assistant; R_n appears at the end of
`rounds[]`, and `PROTECTED_RECENT_ROUNDS=1` auto-protects R_n. During HITL pause R_n has no RoundSummary —
`summarizeRound` runs only on natural round completion, pause skips it — so even removing K_RECENT would not allow round
replace to handle it. K_RECENT here is redundant defense, kept for semantic clarity.

### Decision Matrix

| Scenario                         | rounds[]                             | K_RECENT protects | replacement candidates                       | Fallback                             |
| -------------------------------- | ------------------------------------ | ----------------- | -------------------------------------------- | ------------------------------------ |
| R_1 first round (no prior round) | `[]`                                 | none              | empty                                        | precompact + drop + throw            |
| R_1 HITL resume (no prior)       | `[{U_1, A_1_partial}]`               | R_1               | empty (R_1 has no summary)                   | inProgressRound + drop + throw       |
| R_n normal start (n ≥ 2)         | `[R_1..R_{n-1}]`, tail=[U_n]         | R\_{n-1}          | R*1..R*{n-2} (replace) + R\_{n-1} (k_recent) | round replacement activation or drop |
| R_n HITL resume (n ≥ 2)          | `[R_1..R_{n-1}, {U_n, A_n_partial}]` | R_n               | R*1..R*{n-2} (replace) + R\_{n-1} (k_recent) | inProgressRound + round replacement  |

---

## Configuration

`@zapvol/backend/src/agent/compaction/config.ts`:

| Constant                       | Default                | Meaning                                                                             |
| ------------------------------ | ---------------------- | ----------------------------------------------------------------------------------- |
| `STEP_BUFFER_COUNT`            | 5                      | Design target: N steps without re-triggering after each trigger                     |
| `POST_PRECOMPACT_TOOL_CAP`     | 8_000                  | Single-tool size ceiling after onToolCallFinish precompact                          |
| `OUTPUT_RESERVED_TOKENS`       | 8_000                  | Output budget reserved per round start                                              |
| `PROTECTED_RECENT_ROUNDS`      | 1                      | Most recent N completed rounds skipped at setup-phase round summary                 |
| `MESSAGES_PER_ROUND`           | 2                      | A round occupies 2 UIMessage rows (U+A)                                             |
| `TOOL_COMPACT_TARGET`          | 1_500                  | Tool-compact compressed-tool target token count                                     |
| `TOOL_COMPACT_MIN`             | 4_500                  | Tool-compact candidate min size (3× target ROI threshold)                           |
| `TOOL_TRUNCATE_BUDGET`         | 250                    | Tool-compact hint.budget; size guard threshold rawTokens ≥ × 1.2                    |
| `TOOL_PROTECT_RATIO`           | 0.3                    | Tool-compact volume protection: tail tools within `trigger × this` exempt           |
| `TOOL_HARD_CEILING_RATIO`      | 0.5                    | Tool-compact hard ceiling: single tool > `trigger × this` forced into candidate set |
| `TOOL_PRECOMPACT_THRESHOLD`    | 2_500                  | per-tool precompact trigger threshold                                               |
| `ROUND_SUMMARY_TARGET`         | 3_000                  | Round-summary target token count                                                    |
| `ROUND_TOOL_COMPACT_THRESHOLD` | 500                    | Round summary internal tool size guard                                              |
| `TAIL_OFFLOAD_RATIO`           | 0.5                    | user-input offload tail text > `trigger × this` → file                              |
| `OFFLOAD_DIR_ROUND`            | `conversation_history` | Sandbox path for complete round dumps                                               |
| `OFFLOAD_DIR_TOOL`             | `compacted_outputs`    | Sandbox path for tool raw and oversized user input                                  |

---

## Persistence Fields

`task_message` (rows with role="meta"; `metadata` jsonb carries `CompactBoundaryMetadata`):

```ts
// @zapvol/common/types/ai.ts
{
  createdAt: number,
  subtype: "compact_boundary",
  rounds: Array<{
    assistantId: string,
    status: "summary" | "dropped",
    originalTokens: number,
    summaryTokens: number,
  }>,
  triggeredBy: "setup" | "round_replace" | "k_recent" | "drop",
  preTokens: number,
}
```

`task.metadata` (`@zapvol/common/types/task.ts`):

```ts
{
  lastStepTotalTokens?: number,          // token-budget estimation anchor (carries system + tools)
  inProgressRound?: {                    // exists only during HITL pause (within-round continuity)
    toolCompactions: Record<string, unknown>,
    activatedExtraRounds: number,
  },
  lastRoundToolMap?: {                   // Path A cross-round tool compact carryover (previous round summary not yet ready)
    assistantId: string,                 // matches some round's assistantId in the prefix
    toolCompactions: Record<string, unknown>,  // previous round's serialized toolMap
  },
}
```

The three fields have mutually-exclusive semantics:

- `inProgressRound`: HITL pause/resume continuity within the same round (current round unfinished)
- `lastRoundToolMap`: previous round complete, but RoundSummary not yet generated → R\_{n+1} race fallback
- Neither present: cold start / previous round wound down cleanly (round summary is ready)

`assistant_message.metadata.compaction` (`MessageCompaction`, `@zapvol/common`):

```ts
{
  roundSummary: {
    results: string[],
    fileChanges: { path: string, description: string }[],
    facts: string[],
    keyDecisions: string[],
  },
  originalTokens?: number,               // compaction LLM's usage.inputTokens (absent on failure)
  summaryTokens?: number,                // compaction LLM's usage.outputTokens
  offloadPath?: string,                  // sandbox path for complete round, for read_file
}
```

Clean field separation: **boundary messages** record compaction position; **MessageCompaction** records summary text;
**task.metadata** carries only token-estimation cache and HITL resume state.

---

## File Structure

Reorganized by "object × stage × action" — the directory path itself encodes "what is compacted × when":

```
@zapvol/backend/src/agent/compaction/
├── index.ts                # barrel API
├── types.ts                # CompactionDeps + RoundReplacement + StepRunnerState etc.
├── config.ts               # constants (BUFFER thresholds)
├── budget.ts               # BudgetPolicy + computeBudget (systemTokens/toolsTokens via deps fallback)
├── loop-input.ts           # buildLoopInput + isRoundProtected + applyCompressionPolicy
├── runner.ts               # createStepRunner (per-step Phase 0..6 main loop)
├── input-tokens.ts         # countCurrentStepInputTokens
├── boundary.ts             # findLastBoundary + deriveFromBoundary + RoundStatus type
├── offload.ts              # sandbox offload IO (offloadToSandbox / offloadToolData / offloadUserInput)
│
├── tool/                   # object: tool data
│   ├── precompact.ts       # createPrecompactHook + dedupeByResourceKey (onToolCallFinish hook)
│   ├── compact.ts          # compactTools (step-time LLM compression)
│   ├── drop.ts             # dropTools + makeDropToolCacheEntry (placeholder fallback)
│   ├── restore.ts          # restoreFromMap (cross-step replay leaf)
│   ├── plan.ts             # planToolCompaction (shared between step-time and summarize)
│   ├── build-part.ts       # buildCompactedToolPart + ToolPart/CompactWithPath types
│   └── candidates.ts       # internal helpers (collectToolPartRefs / selectCandidatesByBudget etc.)
│
├── round/                  # object: whole round
│   ├── summarize.ts        # summarizeRound background producer + buildHeuristicSummary fallback
│   ├── apply.ts            # replaceRounds (idempotent leaf)
│   ├── activate.ts         # activateMoreReplacements (step-time reactive)
│   └── build-summary.ts    # buildRoundSummary (round summary UIMessage leaf)
│
├── user-input/             # object: user input
│   └── offload-tail.ts     # offloadHugeUserTexts (huge user text part → sandbox file)
│
└── utils/
    ├── format.ts           # wrapTaskReminder + frameworkSummaryPreamble
    ├── llm.ts              # tryStructuredWithFallback
    ├── messages.ts         # toModelMessages + mergeConsecutiveSameRole + estimateTokens
    ├── model-to-ui.ts      # ModelMessage → UIMessage reverse conversion
    └── text.ts             # stringifyValue / truncateHead
```

~24 .ts files total. New cells (e.g. future user precompute, context setup fallback) drop into the corresponding
subdirectory without needing a global reorganization.

### Entry signatures

```ts
buildLoopInput(messages, compactionMap, deps, checkpoint?) → LoopInput
   LoopInput = {
     modelMessages: ModelMessage[];        // fed to agent.stream({ messages })
     replacedCount: number;                  // already-replaced round count (for stepRunner prefix math)
     replacements: readonly RoundReplacement[];          // Round replace precompute pool for all raw rounds
     protectedStart: number;               // K_RECENT protected zone start
     setupDecisions: {
       replaced: string[];                   // assistantIds replaced during setup
       dropped: string[];                  // assistantIds dropped during setup
     };
   }

findLastBoundary(messages) → CompactBoundaryMetadata | null
   Reverse-scan returning the latest meta=compact_boundary message's metadata

createStepRunner(deps, replacedCount, replacements, protectedStart?, inProgressSeed?)
  → {
      apply(messages) → Promise<CompactResult>;
      readonly toolMap: Map<toolCallId, CompactedToolPart>;
      readonly replacedRoundCount: number;
      readonly extraReplacements: number;                  // replacements activated within this step (wire key remains activatedExtraRounds)
      readonly activatedReplacements: readonly RoundReplacement[];
      readonly precompactedIds: string[];
      readonly serializedPrecompactMap: Record<toolCallId, ToolPart>;
    }

  InProgressSeed = {                                // HITL pause/resume wire format
    toolCompactions: Record<string, unknown>;       // wire key unchanged (= serializedPrecompactMap)
    activatedExtraRounds: number;                   // wire key unchanged (= extraReplacements)
  }

createPrecompactHook(deps, toolMap) → (event: OnToolCallFinishEvent) => Promise<void>
   AI SDK experimental_onToolCallFinish callback — dedupeByResourceKey + single-tool LLM precompact

summarizeRound(deps, round) → Promise<MessageCompaction>
   Never returns null — when both LLM attempts fail, falls back to buildHeuristicSummary deterministic path.
```

Repository layer adds `appendCompactBoundary(taskId, metadata, currentMessageCount)`, invoked by `finalizeRound` at
round end when `newBoundary` is non-null. `getMessages` (UI path) defaults to `WHERE role != 'meta'`; `loadAllMessages`
(backend path) returns the full set.
