---
title: Context Compaction
description:
  Compaction and prompt cache are two independent levers on the same axis — the objective minimizes the sum of both
  costs. The C0-C6 ladder is ordered by information loss; only C2 calls an LLM. Compaction position persists as a
  meta-role message (compact_boundary) inline in the message stream — cross-round derivation is one reverse scan to the
  latest boundary.
lang: en
order: 9
---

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

| Role                         | Type                      | When                          | Reads (consumes)                                                                                                                            | Writes (produces)                                                                                                                               |
| ---------------------------- | ------------------------- | ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `onToolCallFinish`           | **producer**              | Each tool completion          | `toolMap` (self-check to avoid re-compacting)                                                                                               | In-memory `toolMap` (C1 SUPERSEDED placeholder + C2 per-tool LLM precompact) + sandbox `{toolCallId}.json` raw backup                           |
| `stepCompactor.apply`        | **producer + consumer**   | Before each LLM call          | In-memory `toolMap` (replay historical Ct/D1) + `roundReplacements` pool (produced by prepareRoundMessages) + messages for token estimation | In-memory `toolMap` (Phase 3 Ct + Phase 5 D1) + `activatedExtraRounds` counter (Phase 4 Cr)                                                     |
| `prepareRoundMessages`       | **pure consumer**         | Once per round startup        | DB `messages` (with boundaries) + DB `compactionMap` + `checkpoint` (`lastStepTotalTokens` + `inProgressRound` + `lastRoundToolMap`)        | (Writes no persisted state) — only produces `modelMessages` + `roundReplacements` pool + `setupCompactedRounds` for finalization                |
| `finalizeRound` / `onFinish` | **producer**              | After stream drain each round | `captureCheckpoint()` snapshot (with stepCompactor's in-memory state)                                                                       | DB `task.metadata.{lastStepTotalTokens, inProgressRound, lastRoundToolMap}` + DB `compact_boundary` meta msg + enqueue `compaction.summary` job |
| `generateRoundSummary`       | **producer** (background) | 5-30s after each round end    | Round messages + sandbox tool data                                                                                                          | DB `assistant_message.compression` (`MessageCompaction`) + sandbox `{taskId}.md` complete round dump                                            |

**Key observations**:

- **`prepareRoundMessages` is a pure consumer** — it **writes no persisted state**, just reads DB + checkpoint and
  decides each completed round's prefix shape (Cr / Ct / raw / dropped). This is the essence of "rebuild prefix":
  assemble persisted artifacts, don't write new state
- **`stepCompactor.apply` plays both producer + consumer roles** — replay historical decisions (consume toolMap /
  roundReplacements) + add new Ct/Cr/D1 if needed (produce to in-memory toolMap). **All step-time decisions write to
  memory**, serialized to DB by `finalizeRound` at round end
- **`onToolCallFinish` runs on hot path** but only writes in-memory toolMap, **never directly hits DB** — this is the
  key to "zero critical-path DB IO" for within-round compaction
- **`generateRoundSummary` is an async producer**, artifacts appear in DB 5-30s later. At R\_{n+1} startup it may be
  ready or not — Path A handles this race

### Three time scales

Ordered by trigger frequency, higher-frequency layers do lighter work:

| Scale                         | Entry                  | Frequency                     | Decision scope                                                |
| ----------------------------- | ---------------------- | ----------------------------- | ------------------------------------------------------------- |
| **Cross-tool** (call-level)   | `onToolCallFinish`     | Each tool completion, M times | C1 resource dedup + C2 per-tool LLM precompact                |
| **Cross-step** (loop-level)   | `stepCompactor.apply`  | N times before each LLM call  | Replay historical + add Ct / Cr / D1 / D2 if needed           |
| **Cross-round** (round-level) | `prepareRoundMessages` | Once at R\_{n+1} startup      | Prefix shape for each completed round (whole-round decisions) |

**Two extra layers** (not on hot path, but produce critical persisted artifacts):

| Layer                           | Entry                                         | Trigger                                                        |
| ------------------------------- | --------------------------------------------- | -------------------------------------------------------------- |
| **Round-end persistence**       | `finalizeRound` (called by stream `onFinish`) | After stream drain each round, serialize in-memory state to DB |
| **Background async generation** | `generateRoundSummary` (jobQueue enqueue)     | 5-30s LLM call after each round end                            |

The C0-C6 ladder (next section) answers "how to degrade within a single step"; this section answers "how data flows
across rounds". They are complementary.

### Four data states (by lifetime)

Different states use different lifetime management — clean separation between within-round vs cross-round
responsibilities:

| Data                    | Location                           | Lifetime                             | Written by                                         | Read by                                       |
| ----------------------- | ---------------------------------- | ------------------------------------ | -------------------------------------------------- | --------------------------------------------- |
| `messages`              | DB `task_message`                  | **Append-only, raw never rewritten** | `upsertAssistantMessage` / `appendCompactBoundary` | `prepareRoundMessages.splitRoundsAndTail`     |
| `compactionMap`         | DB `assistant_message.compression` | **Append, async-filled**             | Background `generateRoundSummary` (5-30s)          | `prepareRoundMessages.applyCompressionPolicy` |
| `task.metadata`         | DB `task` row                      | **Overwrite per round**              | `finalizeRound`                                    | `loadCompactionCheckpoint`                    |
| `stepCompactor.toolMap` | Memory (closure)                   | **Lives and dies within a round**    | `onToolCallFinish` / `compactTools` / `dropTools`  | `stepCompactor.apply` Phase R replay          |

**Key insights**:

- Cross-round flow **uses no in-memory object**. The in-memory toolMap at R_n's end is GC'd when the round closes —
  **there is no in-memory state to "restore"**
- Cross-round information flows entirely through DB persistence artifacts: `messages` + boundary, `compactionMap`,
  `task.metadata` — three layers
- `task.metadata.lastRoundToolMap` (Path A) is the third-layer extension — serializes the previous round's toolMap into
  metadata as a RoundSummary race fallback

### Rebuild vs Restore — two boundary-crossing semantics

There are two semantics for crossing boundaries — the core distinction is **whether Cr can take over Ct**:

| Scenario                                    | Persisted vs in-memory                                                                                                                                                                                                                      | Semantics                           | Term      |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------- | --------- |
| **HITL pause / resume** (within same round) | **Fully aligned** — toolMap before pause is serialized to `inProgressRound.toolCompactions`; resume rebuilds byte-identically, prefix byte stream matches pre-pause → cache hits                                                            | **Full restore**                    | "restore" |
| **Cross-round R*n → R*{n+1}**               | **Mostly aligned + one possible replacement** — R*n's end toolMap is written to `lastRoundToolMap`; at R*{n+1} startup, Cr may or may not be ready (background async) — if ready, takes over the whole round; if not, Ct continues to apply | **Rebuild with possible carryover** | "rebuild" |

**Core difference**:

- **HITL case**: R_n hasn't ended, `generateRoundSummary(R_n)` hasn't been enqueued → Cr cannot be ready → what's
  persisted is what gets resumed → **full restore**
- **Cross-round case**: R*n has ended, `generateRoundSummary(R_n)` has been running in background for 5-30s, may or may
  not be ready at R*{n+1} startup → if ready, R_n goes through Cr (whole round folded); if not, goes through Ct
  (inheriting previous round's toolMap) → **rebuild with the possibility of Cr replacing Ct**

**Both persistence fields share the same data shape**:

| Field                                            | Written when                               | Content                             |
| ------------------------------------------------ | ------------------------------------------ | ----------------------------------- |
| `task.metadata.inProgressRound.toolCompactions`  | HITL pause                                 | Current round's toolMap serialized  |
| `task.metadata.lastRoundToolMap.toolCompactions` | Round natural complete + toolMap non-empty | Previous round's toolMap serialized |

The two fields' `toolCompactions` have **identical data shape** (both `Record<toolCallId, ToolUIPart>`); only the field
name + semantics differ:

- `inProgressRound` has an extra `activatedExtraRounds` (count of C3/C4 already-activated rounds), no `assistantId`
  (same round)
- `lastRoundToolMap` has an extra `assistantId` (points to previous round's A_n), no `activatedExtraRounds` (new round's
  roundReplacements pool is fresh)

`createStepCompactor` seed priority handles both cases: `inProgressRound` (HITL, highest) > `lastRoundToolMap`
(cross-round when Cr not ready) > `undefined`.

### Cross-round unified mental model — rebuild

Each R\_{n+1} startup `prepareRoundMessages` does NOT "restore the previous round's compaction state machine". It does 5
steps:

```
Step 1 · Load three DB artifacts
   messages         ← DB (with all boundary markers)
   compactionMap    ← DB (RoundSummary per assistant, may be missing)
   checkpoint = {
     lastStepTotalTokens,    // last step's measurement (includes system + tools)
     inProgressRound?,        // only present during HITL pause
     lastRoundToolMap?,       // previous round's Ct toolMap (if Cr not ready)
   }
   ↓
Step 2 · Determine which artifacts are "active"
   findLastCompactBoundary(messages)  →  which rounds are summary / dropped
   effectiveLastRoundToolMap =
      Cr(R_n) already ready → undefined (discard)
      Cr(R_n) not yet ready → lastRoundToolMap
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
only changes round-level status (no LLM call; Cr/dropped just consult compactionMap).

### Same-round three-source decision

For each **completed** round, prefix shape is determined by data-source availability. **Carriers are mutually
exclusive** (the same round cannot have Ct + Cr both applied):

| Data availability                                                                             | Prefix shape                                   | When                                                                   |
| --------------------------------------------------------------------------------------------- | ---------------------------------------------- | ---------------------------------------------------------------------- |
| boundary marker = `"dropped"`                                                                 | **Round dropped entirely**                     | Historical Phase 2 decision, or oldest round evicted                   |
| boundary marker = `"summary"` + `compactionMap` has entry                                     | **Cr** (whole A replaced by RoundSummary text) | Historical Phase 1 decision                                            |
| no boundary + `compactionMap` has entry (R_n background ready)                                | **Cr** (decided in this round's Phase 1)       | R_n only, race A scenario                                              |
| no boundary + `compactionMap` missing (R_n background not ready) + `lastRoundToolMap` present | **Ct** (toolMap applied to A.parts)            | R_n only, **Path A race B/C fallback**                                 |
| Nothing                                                                                       | **raw**                                        | R_n has no large tools, or older round has neither summary nor toolMap |

**`lastRoundToolMap` can only match R_n (the most recent round)**: each round's finalizeRound overwrites the previous
round's entry with its own toolMap, so at most 1 round accumulates. All rounds before R_n can only be Cr / dropped / raw
— no Ct.

### Within-round unified pattern — cross-step follows the same "replay + new compact"

`stepCompactor.apply` is called per step within a round, with a pattern symmetric to cross-round startup:

```
Per step:
  1. Replay historical decisions  (apply all toolMap writes, apply all activated roundReplacements)
  2. Estimate current step token usage
  3. Over trigger? Then append new compaction:
       Phase 3 Ct  compress large tools in uiPending (per-tool LLM)
       Phase 4 Cr  activate more from roundReplacements pool
       Phase 5 D1  placeholder replacement
       Phase 6 D2  throw
```

"Replay + new compact" is the unified pattern of the compaction system — both cross-round and cross-step follow this
rhythm, only differing in data source (DB vs memory) and decision scope (round shape vs uiPending tool).

---

## Mental Model — C0-C6 Ladder

Ordered by information loss. Each level offloads data before degrading — Drop never destroys, it removes references from
the prompt and leaves a `read_file` recovery path.

![C0-C6 compaction ladder](/docs/images/agent-compaction-ladder.svg)

### Naming convention

The ladder splits into two families:

- **C series (Compress)** — C0 / C1 / C2 / C3 / C4: **still recoverable**. The compressed data either stays in memory
  (toolMap), is sandbox-readable via `read_file`, or the round summary preserves semantics. The agent's reasoning path
  sees the compressed form, but details can be fetched on demand.
- **D series (Drop)** — C5 (D1) and C6 (D2): **degradation fallback**. C5 replaces the oldest tool with a placeholder
  (sandbox still readable); C6 throws `ContextLengthError` (all degradation exhausted, main loop handles it).

The code uses a parallel naming based on "what gets compressed": `C1` = compact-deduplicate (resource dedup, sits
between C0 and C2), `Ct` = compact tool (tool layer, maps to C2), `Cr` = compact round (round layer, maps to C3/C4), `D`
= drop (maps to C5/C6). Internally stepCompactor splits these into Phase 0..6 execution stages.

### The full table

| Level | Meaning                                                                                                                                                                     | Trigger Site                                                                                              | Operation                                                                                                        | LLM              | State Layer                                                                                 |
| ----- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- | ---------------- | ------------------------------------------------------------------------------------------- |
| C0    | User-input compression — intercept oversized text pasted in one go (LLM compression cannot touch the user side)                                                             | `prepareRoundMessages` pre-flight (`sanitizeOversizeTail`)                                                | text part → sandbox file, placeholder substitution                                                               | No               | Sandbox                                                                                     |
| C1    | Resource dedup — when the same resource (e.g. same-path read_file) is called multiple times, the older call is fully superseded by the newer one. **Zero information loss** | `onToolCallFinish` entry (before C2)                                                                      | Tool declares `resourceKey`; same-key older entries' `output` replaced with `SUPERSEDED_TOOL_OUTPUT` placeholder | No               | stepCompactor.toolMap (memory, placeholder entry)                                           |
| C2    | Tool-data compression (Ct) — when single tool input/output is too big, extract a summary                                                                                    | (a) `onToolCallFinish` per-tool precompact (after C1); (b) `stepCompactor.apply` Phase 3 in-step backfill | Single tool > `PRECOMPACT_TRIGGER_TOKENS` → call tool's own compactor hook                                       | Yes (background) | stepCompactor.toolMap (memory) + sandbox raw backup                                         |
| C3    | Round-level primary release (Cr) — replace a whole round with its precomputed RoundSummary (semantics preserved, details removed)                                           | `stepCompactor.apply` Phase 4                                                                             | Oldest-first activate non-protected RoundSummary                                                                 | No (precomputed) | `activatedRoundReplacements` (in-memory) + accumulated into `compact_boundary` at round end |
| C4    | K_RECENT downgrade — also fold the most-recent (normally protected) round into summary; injects a reminder so the agent knows to `read_file` for specifics                  | `stepCompactor.apply` Phase 4.5                                                                           | After C3 exhausted, activate K_RECENT-protected round + inject `<task_reminder>`                                 | No               | Same as C3 + one-shot reminder                                                              |
| C5    | D1 drop — no more compression; drop oldest tool as placeholder (sandbox still readable)                                                                                     | `stepCompactor.apply` Phase 5                                                                             | Replace oldest tool with fixed placeholder ToolPart                                                              | No               | toolMap placeholder entry                                                                   |
| C6    | D2 throw — all degradation exhausted, throw `ContextLengthError` to the main loop (switch larger window or abort)                                                           | `stepCompactor.apply` Phase 6                                                                             | throw                                                                                                            | —                | Handled by main loop                                                                        |

Only C2 calls an LLM; everything else (C0 / C1 / C3 / C4 / C5 / C6) is O(1) substitution. C1 runs **before** C2 inside
`onToolCallFinish` precisely because it's zero-loss — once a read has been superseded by a newer read, there's no point
spending an LLM call to compact it.

The ladder covers only step-time degradation. **Long-conversation overflow has an additional setup-time round drop**,
operating at round granularity rather than single tool — see the next section.

---

## Long-Conversation Fallback — Setup-Time Round Drop

The C0-C6 ladder is the step-time degradation path, scoped to **R_n's interior**. Cross-round accumulation (50+ rounds
in a conversation, all already summarized but still taking too many tokens) is handled by `prepareRoundMessages` via a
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
`RoundSummary.offloadPath` points to a complete round dump in sandbox (`{OFFLOAD_DIR}/{taskId}.md`), and the agent can
retrieve it via `read_file`.

Dropped and summarized partitioning is recorded in a `compact_boundary` meta-role message inline in the message stream
(see [Compaction Position — boundary marker](#compaction-position--boundary-marker)). At the next round's start,
`prepareRoundMessages` scans backward once via `findLastCompactBoundary(messages)` to obtain the current full partition,
then derives initial state by direct `assistantId → status` lookup.

Why isn't there a corresponding round-drop at step time? stepCompactor's main job is handling R_n's interior
accumulation (new tool output), which C5 D1 covers. The "too many old summaries" scenario is cross-round accumulation,
naturally handled by setup-time Phase 2 at the next round's start — step-time doesn't duplicate round-level drop logic.

---

## Tier C1 — Resource Dedup (Later Call Supersedes Earlier)

Within the C0-C6 ladder, C1 is the **zero-loss** tier — tools self-declare a `resourceKey`, enabling "later call on the
same resource fully supersedes earlier".

![Tier C1 resource dedup before / after](/docs/images/agent-compaction-cd-dedup.svg)

### Scenario

A very common pattern in agent ReAct loops:

```
step 3:  read_file("auth.ts") → 5 KB raw
step 7:  edit_file modified auth.ts
step 10: read_file("auth.ts") → 5 KB raw (new version)
```

The step-3 read result is fully obsolete, yet still occupies 5 KB and may mislead the LLM into using the old version.
**C1, on completion of step 10, immediately replaces the step-3 entry with a placeholder** (~50 bytes, **~99%
savings**), with zero information loss — the old version was completely superseded by the new one anyway.

Compared to C2 LLM compression (5 KB → 1.5 KB ≈ 70% savings), **C1 saves ~10× more, calls no LLM**, and is an O(1)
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

| Class           | Tool                      | C1 participates | Reason                                                                                                                  |
| --------------- | ------------------------- | --------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Idempotent read | read_file / ls / glob     | ✓               | Same input on later call fully supersedes earlier                                                                       |
| Query           | grep / web_search         | ✗               | Results may change as files mutate or web content updates; often subject to maxMatches truncation                       |
| Write op        | write_file / edit_file    | ✗               | Has side effects, must never be "superseded"                                                                            |
| Command         | shell                     | ✗               | Side effects + state varies every time                                                                                  |
| Interaction     | askUserQuestion / confirm | ✗               | Each call is a new interaction                                                                                          |
| Delegation      | task (subagent)           | ✗               | Each task is different                                                                                                  |
| MCP             | (depends on server)       | ✗ (default)     | Server doesn't implement `resourceKey` → skipped; DynamicToolUIPart type naturally skipped during the supersession scan |

### Trigger flow

```
tool execute returns → onToolCallFinish entry:

  ① Tier C1 — resource dedup (BEFORE the new tool enters toolMap)
     newKey = config.resourceKey(toolName, input)
     if newKey === null → skip C1
     else scan toolMap.entries():
        for each (oldId, oldPart):
           already-superseded placeholder → skip (idempotent)
           non-`tool-*` type → skip (dynamic-tool and other dynamic forms)
           oldKey = resourceKeyOf(oldTool, oldPart.input)
           if oldKey === newKey:
              toolMap.set(oldId, { ...oldPart, output: SUPERSEDED_TOOL_OUTPUT })

  ② Tier C2 — LLM compression of the current tool (existing path)
     if tokens >= PRECOMPACT_TRIGGER_TOKENS → compactor LLM → toolMap.set(thisId, ...)
```

C1 handles **historic entries** (placeholder-ing other toolCallIds); C2 handles **the current tool** (whether this
toolCallId itself needs compression). They run serially as independent decisions.

### Placeholder shape

```ts
SUPERSEDED_TOOL_OUTPUT = {
  superseded: true,
  text: "[Superseded by a later call with the same target. See the most recent call below.]",
};
```

Replaces the ToolUIPart's `output` field, **preserving input** — the LLM still sees that it once queried this resource
(`{ path: "auth.ts" }` remains visible), preventing wasteful re-reads.

### Interplay with other mechanisms

| Mechanism               | Relationship                                                                                                                                                               |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Phase R replay          | **No change** — `applyToolRestoration` applies the toolMap; if an entry is a placeholder, the prefix shows the placeholder. Effect propagates naturally.                   |
| HITL pause / resume     | Placeholder entries are serialized the same way as raw entries via `task.metadata.inProgressRound.toolCompactions` and restored on resume.                                 |
| Cr primary release (C3) | No conflict — at round end the whole round folds into a RoundSummary and C1's transient state vanishes; the compaction LLM sees the `superseded` flag and skips that tool. |
| Compaction boundary     | **Unrelated** — C1 mutates the in-memory toolMap; it does not write into boundary metadata. Boundaries record only round-level compaction.                                 |

### Performance

- toolMap scan: O(N), N = single round's total tool calls, < 50 in practice, < 1 ms
- `resourceKey` hook is pure computation, no LLM, no IO
- No reverse index needed

### Configuration

`@zapvol/backend/src/agent/compaction/config.ts` defines `SUPERSEDED_TOOL_OUTPUT` as the only C1-related constant.
There's no C1 threshold — it's a semantic decision based on `resourceKey`, independent of token volume.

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
W_eff   = contextWindow - W_system - W_tools - W_OUTPUT
BUFFER  = MIN_STEPS_BETWEEN_TRIGGERS × MAX_POST_PRECOMPACT_TOOL_TOKENS
        = 5 × 8000 = 40K
trigger = W_eff - BUFFER
stop    = trigger - BUFFER
```

| Window                            | W_eff | trigger | stop | Utilization |
| --------------------------------- | ----- | ------- | ---- | ----------- |
| 200K (Sonnet 4.6 / Opus 4.7)      | 177K  | 137K    | 97K  | 69%         |
| 1M (Sonnet 4.6 [1M] / Gemini 2.5) | 977K  | 937K    | 897K | 94%         |

After each trigger, BUFFER leaves a 5 × 8K headroom — the next 5 steps stay below trigger provided each adds no more
than one max-tool output. Changing `MIN_STEPS_BETWEEN_TRIGGERS` or `MAX_POST_PRECOMPACT_TOOL_TOKENS` recalibrates BUFFER
automatically.

---

## End-to-End Timing — One Round's Core Nodes

Every node strung into one trace. Shows what is written to memory / sandbox / DB at each moment. The "Four Entry Points"
section below is the code-level zoom-in; this section is the overview.

```mermaid
sequenceDiagram
    actor C as caller · task-orchestrator
    participant R as runAgentLoop
    participant P as prepareRoundMessages · orchestrator
    participant S as stepCompactor
    participant A as agent.stream · AI SDK
    participant F as finalizeRound · task-service
    participant D as DB / sandbox
    participant B as background · generateRoundSummary

    rect rgba(96, 165, 250, 0.18)
        Note over C,D: ① Round entry
        C->>D: loadAllMessages + compactionMap + task.metadata
        D-->>C: messages (incl. boundary) · checkpoint
        C->>R: runAgentLoop(messages, checkpoint)
        R->>R: seed context.lastStepTotalTokens
        R->>P: prepareRoundMessages(messages, compactionMap)
        P->>P: splitRoundsAndTail (skip meta role)
        P->>P: sanitizeOversizeTail (C0) · sandbox offload
        P->>P: findLastCompactBoundary · deriveFromBoundary
        P->>P: applyCompressionPolicy (if &gt; trigger)
        P-->>R: modelMessages · roundReplacements · setupCompactedRounds
        R->>R: findLastCompactBoundary (lock prevBoundary)
        R->>S: createStepCompactor(deps, inProgressSeed?)
    end

    rect rgba(251, 191, 36, 0.18)
        Note over R,A: ② Step loop · 1..N steps (AI SDK internal)
        R->>A: agent.stream(modelMessages)
        loop each step
            A->>S: prepareStep (before each step)
            S->>S: Phase R replay · toolMap + appliedCount
            S->>S: Phase 2 budget check
            S->>S: C2/C3/C4 compact · C5 drop / C6 throw (per budget pressure)
            A->>A: LLM call · model response
            A->>S: onToolCallFinish · C1 dedup + C2 compactor → toolMap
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
        B->>D: offloadRound → sandbox · OFFLOAD_DIR/taskId.md
        B->>D: updateMessageCompaction → assistant.compression
    end
```

### Persistence Summary — What Gets Stored When

In chronological order:

| #    | When                                                                | To                                                                  | Content                                                                                        | Lifetime                                     |
| ---- | ------------------------------------------------------------------- | ------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- | -------------------------------------------- |
| 1    | Round start C0 (sanitizeOversizeTail)                               | Sandbox `{TOOL_DATA_OFFLOAD_DIR}/{taskId}/user-input-{partKey}.txt` | User's oversized text                                                                          | Task lifetime                                |
| 1.5  | Step C1 resource dedup (onToolCallFinish entry)                     | `stepCompactor.toolMap` (memory, **mutates existing entry**)        | Older same-resourceKey entry's `output` replaced with SUPERSEDED placeholder (input preserved) | Current runAgentLoop loop                    |
| 2    | Step C2 sync (onToolCallFinish)                                     | `stepCompactor.toolMap` (memory)                                    | Compacted ToolUIPart                                                                           | Current runAgentLoop loop                    |
| 3    | Step C2 async (onToolCallFinish)                                    | Sandbox `{TOOL_DATA_OFFLOAD_DIR}/{taskId}/{toolCallId}.json`        | Raw tool input/output                                                                          | Task lifetime                                |
| 4    | Step C3/C4 (stepCompactor.apply)                                    | `roundCompaction.appliedCount` (memory)                             | Counter increment                                                                              | Current runAgentLoop loop                    |
| 5    | Step C5 D1 (stepCompactor.apply)                                    | `stepCompactor.toolMap` (memory)                                    | Placeholder ToolPart                                                                           | Current runAgentLoop loop                    |
| 6    | Step onStepFinish                                                   | `context.lastStepTotalTokens` (memory, overwrite)                   | Step's measured `usage.totalTokens`                                                            | Current round                                |
| 7    | Round end upsertAssistantMessage                                    | DB `task_message` (role=assistant)                                  | `parts` + `metadata` + `totalUsage`                                                            | Persistent                                   |
| 8    | Round end appendCompactBoundary (if new)                            | DB `task_message` (role=meta)                                       | `CompactBoundaryMetadata` (accumulated rounds[] + triggeredBy + preTokens)                     | Persistent                                   |
| 9    | Round end updateTaskMetadata                                        | DB `task.metadata.lastStepTotalTokens`                              | This round's final measured totalTokens                                                        | Persistent (overwrite per round)             |
| 10   | Round end updateTaskMetadata (HITL pause)                           | DB `task.metadata.inProgressRound`                                  | `toolCompactions` + `activatedExtraRounds`                                                     | Until round completes / cleared              |
| 10.5 | Round end updateTaskMetadata (natural complete + toolMap non-empty) | DB `task.metadata.lastRoundToolMap`                                 | `assistantId` + `toolCompactions` (Path A cross-round Ct carryover)                            | Until next round's Cr is ready / overwritten |
| 11   | Background offloadRound                                             | Sandbox `{OFFLOAD_DIR}/{taskId}.md`                                 | Complete round content                                                                         | Task lifetime                                |
| 12   | Background generateRoundSummary complete                            | DB `assistant_message.compression` (jsonb col)                      | `MessageCompaction` (roundSummary + offloadPath + tokens)                                      | Persistent                                   |

### Consumption in the Next Round

How these persisted artifacts are consumed at the next round's start:

| Field                                                            | Consumer                                                                       | Usage                                                                                          |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------- |
| `task_message` role=meta (boundary)                              | `prepareRoundMessages` → `findLastCompactBoundary`                             | Derives prefix shape (assistantId → status lookup)                                             |
| `task_message.compression` (per assistant row) → `compactionMap` | `prepareRoundMessages` → `buildResult`                                         | Use RoundSummary text to replace raw assistant                                                 |
| `task.metadata.lastStepTotalTokens`                              | `runAgentLoop` → seed `context.lastStepTotalTokens`                            | One of two anchors for next round's `inputTokens` estimation (carries system + tools overhead) |
| `task.metadata.inProgressRound`                                  | `createStepCompactor` (`inProgressSeed` param, highest priority)               | HITL resume rebuilds toolMap + appliedCount (within-round continuity)                          |
| `task.metadata.lastRoundToolMap`                                 | `prepareRoundMessages` applies to prefix + `createStepCompactor` seed (Path A) | Cross-round Ct carryover: race fallback when previous Cr isn't ready                           |
| Sandbox `{toolCallId}.json` / `{taskId}.md`                      | Agent's own `read_file` tool calls                                             | Recover dropped or summarized originals                                                        |

Note: sandbox files **do not participate in replay** (replay sources are the in-memory toolMap + DB compactionMap). The
sandbox is an "agent-readable" side channel only. All replay data sources live in memory or DB.

---

## Four Entry Points

| Entry                  | Trigger               | File                  |
| ---------------------- | --------------------- | --------------------- |
| `prepareRoundMessages` | Round start, one-shot | `orchestrator.ts`     |
| `stepCompactor.apply`  | Every prepareStep     | `step-compactor.ts`   |
| `onToolCallFinish`     | Each tool completion  | `tool-precompact.ts`  |
| `generateRoundSummary` | Round end, background | `round-precompact.ts` |

### `prepareRoundMessages` — round start

```
splitRoundsAndTail(messages)
   skips role="meta" boundary messages
   → { rounds: [R_1..R_n-1], tail: [U_n] }
↓
sanitizeOversizeTail(tail, trigger × TAIL_CEILING_RATIO)               // C0
↓
findLastCompactBoundary(messages)                                      // reverse scan once
   → CompactBoundaryMetadata | null
↓
effectiveLastRoundToolMap = checkpoint.lastRoundToolMap (if Cr not ready)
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
                      + push RoundReplacement to Cr precompute pool
                      + K_RECENT-protected rounds also pushed (protectedFromIndex marks the boundary))
↓
toModelMessages(uiMessages)
```

R\_{n-1} enters the new round's prefix in Ct-compacted shape if `lastRoundToolMap` applies (Path A — race fallback when
its RoundSummary isn't yet ready); otherwise raw. If still over trigger, stepCompactor's C3/C4 folds it during step
time. See [Path A — Cross-round Ct carryover](#path-a--cross-round-ct-carryover).

### `stepCompactor.apply` — per-step

```
Phase 0 fast path
   if !hasReplayState && tokens0 < trigger → pass raw through

Phase 1 Replay (byte-identical reconstruction of previous step's end state)
   ui = toUIMessages(allMessages)
   ui = applyRoundReplacements(ui, replacements, activatedExtraRounds)
   uiPending = applyToolRestoration(uiPending, toolMap)              // in-memory Map

Phase 2 Budget
   currentTokens = lastStepTotalTokens + tokens(tail-after-assistant)
   if < trigger → return replayed result

Phase 3 Ct  compactTools
   trigger drives the protection ratio, stop is the hysteresis stop threshold
   oldest-first → planToolCompaction → LLM compactor → write toolMap

Phase 4 Cr C3  primary release
   while appliedCount < protectedFromIndex && tokens > stop:
     tokens -= replacement.tokenReduction
     appliedCount++

Phase 4.5 Cr C4  K_RECENT downgrade
   if tokens > stop && appliedCount < length:
     extend up to length, activating K_RECENT rounds
     deps.addReminder("[Context degraded] Recent round(s) R_n folded ...")

Phase 5 D1  dropTools
   if tokens > trigger:
     drop oldest tool as placeholder, write toolMap

Phase 6 D2
   if tokens > trigger: throw ContextLengthError(currentTokens, trigger, stop)
```

A `cache.loop_compaction_event` log fires on every C3/C4/C5 trigger. `stepsSinceLastTrigger` is the core metric for
BUFFER sizing — target ≥ 5.

### `onToolCallFinish` — per-tool precompact (C2)

```
Tool execute returns → estimate { input, output } tokens
↓
tokens < PRECOMPACT_TRIGGER_TOKENS (2500) → skip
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

### `generateRoundSummary` — round end, background

```
finalizeRound
   if awaitingHitl: write task.metadata.inProgressRound, skip enqueue
   else: clear inProgressRound, enqueue generateRoundSummary
↓
generateRoundSummary (background)
   compactToolParts(assistant)              // pre-compact internal tool data
   offloadRound(complete round → sandbox)
   tryStructuredWithFallback                // compaction LLM extracts RoundSummary (JSON schema)
   write assistant.metadata.MessageCompaction = {
     roundSummary: { results, fileChanges, facts, keyDecisions },
     originalTokens, summaryTokens, offloadPath
   }
```

The next round's `prepareRoundMessages` reads MessageCompaction from DB and decides whether to convert that round to
summary.

---

## State Ownership — Three Layers

Each compaction decision lives at the layer matching its lifetime.

### Cross-step (loop interior, ms scale)

Data source is stepCompactor's closure memory.

```ts
toolCompaction.compactedParts: Map<toolCallId, ToolPart>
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
stepCompactor closure from this field.

### Cross-round (minutes to days)

The diagram below puts six R_n artifacts side-by-side along the "produced → persisted → recovered next round" axis —
quickly compare what crosses rounds vs what doesn't:

![R_n compaction → R_{n+1} recovery handoff](/docs/images/agent-compaction-cross-round-handoff.svg)

Data source is DB:

- **`task_message` rows with role="meta" and `compact_boundary` subtype** — the sole authoritative source of compaction
  position; accumulated partition (`rounds[] = { assistantId, status, tokens }`). `findLastCompactBoundary` scans
  backward once to retrieve the full state.
- `assistant_message.metadata.compaction.roundSummary` — Cr canonical record (summary text storage; the boundary
  references it via `assistantId`).
- `task.metadata.lastStepTotalTokens` — token budget estimation anchor (carries `system + tools` overhead).
- `task.metadata.lastRoundToolMap` — **Path A cross-round Ct carryover**: present when the most recent round's
  RoundSummary is not yet ready; carries the Ct-compacted ToolPart map from that round.

`prepareRoundMessages` performs a single reverse scan for the boundary, then derives round prefix shape directly via
`assistantId → status` lookup. When a round end adds new compaction, `finalizeRound` appends a new accumulating boundary
(see [Compaction Position — boundary marker](#compaction-position--boundary-marker)).

The sandbox holds only raw tool data (`{toolCallId}.json`) and complete round dumps (`{taskId}.md`) for agent
`read_file` recovery. It does not participate in replay. All replay data sources live in memory or DB.

### Path A — Cross-round Ct carryover

Round end fires `generateRoundSummary` as an async background job (LLM 5-30s). If the user sends R\_{n+1} immediately
after R_n completes (race condition), R_n's RoundSummary may not be ready at the next round start — the Cr path is
unavailable.

The cost of not carrying state forward is **information loss**:

- R_n's raw tool calls enter the prefix in raw form
- If token usage exceeds trigger and K_RECENT protection is breached → only D1 whole-round drop remains
- **The user's most recent instruction / agent's freshly-discovered facts are lost**

`lastRoundToolMap` persists the previous round's Ct toolMap to `task.metadata`, and R\_{n+1} startup applies it at two
layers:

1. **`prepareRoundMessages` prefix construction**: apply toolMap to R_n's assistant.parts → R_n enters the prefix in
   Ct-compacted shape (each tool output replaced by its compressed placeholder)
2. **`createStepCompactor` seed**: feed the toolMap to stepCompactor so step replay also reflects the compacted shape

R\_{n+1}'s one-shot decision (made only inside prepareRoundMessages, never switched within the round):

```
if compactionMap[R_n].roundSummary ready:
    use Cr (replace whole round with summary), discard toolMap
    → lastRoundToolMap entries' toolCallIds don't exist in the new prefix, auto-invalidated
elif lastRoundToolMap present:
    use Ct (apply toolMap to R_n.assistant.parts)
    → information quality degrades, not lost
else:
    raw enters the prefix (R_n had no large tools, or no Ct compaction)
```

**At most 1 round accumulates**: R*{n+1}'s `finalizeRound` overwrites R_n's entry with its own toolMap; if R_n's Cr is
ready at R*{n+1} startup it's cleared (no stale entries retained).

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
the number reflects compacted state, ~30K drift) — this is the root cause of K_RECENT protection being breached by D1 in
race B/C (see walkthrough §1.5).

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
  triggeredBy: "setup" | "C3" | "C4" | "C5",
  preTokens: number,                 // input tokens at trigger time (observation only)
}
```

`rounds[]` is **accumulative**, not delta — every boundary contains all previously recorded rounds plus this round's
additions. `prepareRoundMessages` only reads the most recent one; no history merge needed.

### When to write

`finalizeRound` computes `newBoundary` at round end and writes only when this round's compaction state has new rounds
compared to the previous boundary. Predicate:

```
prevCount    = prevBoundary?.rounds.length ?? 0
currentCount = setupCompactedRounds.summarized.length
             + setupCompactedRounds.dropped.length
             + stepCompactor.activatedRoundReplacements.length

currentCount > prevCount → repo.appendCompactBoundary(...)
```

Step-time C3/C4/C5 decisions do not immediately write a boundary — they are transient within-round state. Persistence
consolidates at natural round completion or HITL pause.

### Which nodes shape newBoundary

`newBoundary.rounds[]` is assembled from three data sources, oldest to newest:

![How newBoundary is formed from three data sources](/docs/images/agent-compaction-boundary-sources.svg)

```
   prevBoundary.rounds[]            ← Source 1: the previously written boundary
              │
              ▼  Used as the lookup table in deriveFromBoundary
   prepareRoundMessages:
     deriveFromBoundary → initial roundStatus (boundary's recorded rounds get summary/dropped)
              │
              ▼  Source 2: setup phase appends (if inputTokens > trigger)
     applyCompressionPolicy:
       Phase 1: raw → summary appended (K_RECENT-protected skipped)
       Phase 2: summary → dropped appended (long-conversation fallback)
              │
              ▼  tallyStatus produces
     setupCompactedRounds.{summarized: string[], dropped: string[]}

   (round enters step loop — multiple steps, Cr may activate multiple times)
              │
              ▼  Source 3: step time, appended inside stepCompactor
   stepCompactor.apply runs repeatedly, within which:
     Phase 4 C3: activate non-protected round replacement → appliedCount++
     Phase 4.5 C4: same (K_RECENT-protected replacements)
              │
              ▼  step loop closes
     stepCompactor.activatedRoundReplacements ← [r1, r2, ...]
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

| Source                                        | When produced                             | Position in newBoundary.rounds[]                   |
| --------------------------------------------- | ----------------------------------------- | -------------------------------------------------- |
| 1. `prevBoundary.rounds[]`                    | Previous round end                        | Full prefix (restored via deriveFromBoundary)      |
| 2. `setupCompactedRounds` (Phase 1/2 appends) | This round's `prepareRoundMessages` entry | Appended after 1 (same dropped → summarized order) |
| 3. `stepCompactor.activatedRoundReplacements` | This round's step loop (C3/C4 triggers)   | Appended after 2                                   |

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

| Position                               | Expected reads                    | Placement condition                                                                          | Long loop (20 step) | Short loop (2 step) | 1-step round |
| -------------------------------------- | --------------------------------- | -------------------------------------------------------------------------------------------- | ------------------- | ------------------- | ------------ |
| `mid-prefix` (`compactedPrefixEnd`)    | Every step in loop                | `stepIndex >= 1 && extraBreakpointAt >= 0`                                                   | N≈19                | N≈1                 | N=0          |
| `last_user`                            | Multi-step ReAct reads            | `hasToolUse` (scan messages)                                                                 | N≈19                | N≈1                 | N=0          |
| Double breakpoint (C3/C4 trigger step) | Old cache still alive, hit-on-old | `stepIndex >= 1` && both breakpoints valid && `priorExtraBreakpointAt !== extraBreakpointAt` | near-zero cost      | —                   | —            |
| `last_message`                         | N≈1 borderline negative ROI       | Skipped by default                                                                           | —                   | —                   | —            |

Double breakpoint handles cache breakpoint drift. On the step where C3/C4 triggers and `extraBreakpointAt` moves to a
new position, both the old and new positions are marked. The old cache is still alive so this step still hits the old
breakpoint; the new one warms the next step. Markers do not trigger duplicate writes, so the cost is close to zero.
Exact predicate (`applyCacheControl`): `stepIndex >= 1` AND both `extraBreakpointAt` / `priorExtraBreakpointAt` are
valid (≥ 0 numbers) AND they differ — the first step (step 0) or any invalid side skips the double breakpoint.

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
   skip enqueue round summary      enqueue generateRoundSummary
              │                       │
   wait for user → new runAgentLoop  next round
              ↓
   Loop K+1 start:
   inProgressRound seeds stepCompactor closure
   (toolMap + activatedExtraRounds reconstructed)
```

`splitRoundsAndTail` treats A_n with an `input-available` tool as a complete assistant; R_n appears at the end of
`rounds[]`, and `K_RECENT_ROUNDS_RAW=1` auto-protects R_n. During HITL pause R_n has no RoundSummary —
`generateRoundSummary` runs only on natural round completion, pause skips it — so even removing K_RECENT would not allow
Cr to fold it. K_RECENT here is redundant defense, kept for semantic clarity.

### Decision Matrix

| Scenario                         | rounds[]                             | K_RECENT protects | Cr candidates                     | Fallback                     |
| -------------------------------- | ------------------------------------ | ----------------- | --------------------------------- | ---------------------------- |
| R_1 first round (no prior round) | `[]`                                 | none              | empty                             | C2 + C5 + throw              |
| R_1 HITL resume (no prior)       | `[{U_1, A_1_partial}]`               | R_1               | empty (R_1 has no summary)        | inProgressRound + D1 + throw |
| R_n normal start (n ≥ 2)         | `[R_1..R_{n-1}]`, tail=[U_n]         | R\_{n-1}          | R*1..R*{n-2} (C3) + R\_{n-1} (C4) | Cr activation or D1          |
| R_n HITL resume (n ≥ 2)          | `[R_1..R_{n-1}, {U_n, A_n_partial}]` | R_n               | R*1..R*{n-2} (C3) + R\_{n-1} (C4) | inProgressRound + Cr         |

---

## Configuration

`@zapvol/backend/src/agent/compaction/config.ts`:

| Constant                          | Default                | Meaning                                                                   |
| --------------------------------- | ---------------------- | ------------------------------------------------------------------------- |
| `MIN_STEPS_BETWEEN_TRIGGERS`      | 5                      | Design target: N steps without re-triggering after each trigger           |
| `MAX_POST_PRECOMPACT_TOOL_TOKENS` | 8_000                  | Single-tool size ceiling after onToolCallFinish precompact                |
| `W_OUTPUT`                        | 8_000                  | Output budget reserved per round start                                    |
| `K_RECENT_ROUNDS_RAW`             | 1                      | Most recent N completed rounds skipped at setup-phase Cr                  |
| `ROUND_UI_SPAN`                   | 2                      | A round occupies 2 UIMessage rows (U+A)                                   |
| `TOOL_TARGET_TOKENS`              | 1_500                  | Ct compressed-tool target token count                                     |
| `TOOL_MIN_TOKENS`                 | 4_500                  | Ct candidate min size (3× target ROI threshold)                           |
| `TOOL_TRUNCATE_TOKENS`            | 250                    | Ct hint.budget; size guard threshold rawTokens ≥ × 1.2                    |
| `TOOL_KEEP_BUDGET_RATIO`          | 0.3                    | Ct volume protection: tail tools within `trigger × this` exempt           |
| `TOOL_HARD_CEILING_RATIO`         | 0.5                    | Ct hard ceiling: single tool > `trigger × this` forced into candidate set |
| `PRECOMPACT_TRIGGER_TOKENS`       | 2_500                  | C2 onToolCallFinish trigger threshold                                     |
| `ROUND_TARGET_TOKENS`             | 3_000                  | Cr round-summary target token count                                       |
| `ROUND_TOOL_OUTPUT_TOKENS`        | 500                    | Cr internal tool size guard                                               |
| `TAIL_CEILING_RATIO`              | 0.5                    | C0 user tail text > `trigger × this` → file                               |
| `OFFLOAD_DIR`                     | `conversation_history` | Sandbox path for complete round dumps                                     |
| `TOOL_DATA_OFFLOAD_DIR`           | `compacted_outputs`    | Sandbox path for tool raw and oversized user input                        |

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
  triggeredBy: "setup" | "C3" | "C4" | "C5",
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
  lastRoundToolMap?: {                   // Path A cross-round Ct carryover (previous Cr not yet ready)
    assistantId: string,                 // matches some round's assistantId in the prefix
    toolCompactions: Record<string, unknown>,  // previous round's serialized toolMap
  },
}
```

The three fields have mutually-exclusive semantics:

- `inProgressRound`: HITL pause/resume continuity within the same round (current round unfinished)
- `lastRoundToolMap`: previous round complete, but RoundSummary not yet generated → R\_{n+1} race fallback
- Neither present: cold start / previous round wound down cleanly (Cr is ready)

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

## Compaction Audit — `compaction_production` + `compaction_application`

The five states above (messages / boundary / compactionMap / task.metadata / sandbox) are **runtime data required by hot
path**. To **observe / tune / monitor** compaction behavior (race B frequency, Ct vs Cr trigger distribution, artifact
reuse count, raw vs compacted diff), an independent **audit layer** is needed.

Two independent audit tables, 1:N relation, append-only, **fully decoupled from hot path** (fire-and-forget, failure
does not block main flow):

| Table                    | Purpose                                                                                                                                                       | Written by                                                            |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| `compaction_production`  | Records compaction-artifact creation events: C2 Ct LLM precompact / C1 dedup placeholder / D1 drop placeholder / Cr round summary                             | `onToolCallFinish` / `stepCompactor` Phase 5 / `generateRoundSummary` |
| `compaction_application` | Records when an artifact is applied to a prefix: setup phase decisions (setup_cr / setup_dropped / setup_path_a_ct) + stepCompactor Phase 4/4.5/5 activations | `prepareRoundMessages` / `stepCompactor.apply`                        |

**One production can be applied N times** (a C2 artifact is applied during Phase R replay in every subsequent step — but
**Phase R replay does NOT record application** because it's "continuation of past decision", not a new action).

**Core fields** (see `packages/common/src/types/compaction-audit.ts`):

```ts
// compaction_production
{
  id, task_id, assistant_id,
  production_type: 'ct_llm_precompact' | 'cd_dedup_supersede' | 'd1_drop_placeholder' | 'cr_round_summary',
  triggered_by: 'onToolCallFinish' | 'stepCompactor' | 'generateRoundSummary',
  raw_data_ref: { type: 'sandbox' | 'message', path? | messageId? },  // reference, not a copy
  raw_size_bytes, compacted_size_bytes,
  compacted_data: JSONB,                                              // inline compacted content (< 5K typically)
  tool_call_id, tool_name, metadata,
  created_at,
}

// compaction_application
{
  id, task_id, assistant_id,
  application_type: 'setup_cr' | 'setup_dropped' | 'setup_path_a_ct'
                  | 'step_cr_activate' | 'step_d1_apply',
  triggered_by: 'prepareRoundMessages' | 'stepCompactor',
  step_index, phase, seq_in_step,            // time-series coordinates
  production_id,                              // FK, nullable (some applications don't point to one production)
  tokens_before, tokens_after,
  metadata, applied_at,
}
```

### Typical queries

```sql
-- 1. Full compaction history for task X (production + application)
SELECT * FROM compaction_production WHERE task_id = 'X' ORDER BY created_at;
SELECT * FROM compaction_application WHERE task_id = 'X' ORDER BY applied_at;

-- 2. What did a step actually apply (ORDER BY seq_in_step)
SELECT application_type, phase, tokens_before, tokens_after, metadata
FROM compaction_application
WHERE task_id = 'X' AND assistant_id = 'A_n' AND step_index = 5
ORDER BY seq_in_step;

-- 3. Path A race-engagement frequency (setup_path_a_ct trigger count)
SELECT COUNT(*) FROM compaction_application WHERE application_type = 'setup_path_a_ct';

-- 4. Per-artifact reuse count + savings
SELECT p.id, p.production_type, p.tool_name,
       (p.raw_size_bytes - p.compacted_size_bytes) AS bytes_saved,
       COUNT(a.id) AS applied_count
FROM compaction_production p
LEFT JOIN compaction_application a ON a.production_id = p.id
WHERE p.task_id = 'X'
GROUP BY p.id
ORDER BY applied_count DESC;

-- 5. Step-level aggregate (can be materialized as v_compaction_step VIEW)
SELECT step_index, phase,
       COUNT(*) FILTER (WHERE application_type = 'step_cr_activate') AS cr_count,
       COUNT(*) FILTER (WHERE application_type = 'step_d1_apply') AS d1_count,
       MIN(tokens_before) AS step_start_tokens,
       MAX(tokens_after) AS step_end_tokens
FROM compaction_application
WHERE task_id = 'X' AND assistant_id = 'A_n' AND step_index IS NOT NULL
GROUP BY step_index, phase
ORDER BY step_index;
```

### Admin API

`/api/admin/compaction/tasks/:taskId/history` — list full production + application audit
`/api/admin/compaction/tasks/:taskId/metrics` — aggregate metrics `/api/admin/compaction/productions/:id/diff` — single
production's raw (read from sandbox) vs compacted diff

### Write semantics — non-blocking, batched + graceful

`CompactionAuditService.recordProduction` / `recordApplication` are **fire-and-forget** (return `void`, not Promise).
Caller pushes to in-memory buffer and returns immediately — **0 ms hot-path blocking** (< 1 µs).

**Flush triggers** (whichever fires first):

| Condition   | Default                     | Description                                                                                   |
| ----------- | --------------------------- | --------------------------------------------------------------------------------------------- |
| Buffer full | `FLUSH_BATCH_SIZE = 50`     | When production + application total reaches threshold, flush immediately (cancels setTimeout) |
| Timer       | `FLUSH_INTERVAL_MS = 200ms` | Fallback for low-frequency scenarios                                                          |

On flush, production / application repos run concurrently via `safePromise` with batch insert (`recordBatch`) — **single
SQL statement, multiple rows** — significantly reducing PG roundtrips.

**Why `safePromise` over `Promise.all`**:

- `Promise.all` first-rejection short-circuit — one table failure would make the other batch count as "failed" too
- `safePromise` (`@zapvol/common`) catches each independently + 5s timeout, **always resolves**
- Result: production failure doesn't affect application, and vice versa; one table hung doesn't deadlock the audit flush

**Failure handling**: `safePromise` returns `SafeResult[]`, **logged independently per side**:

- `audit.production_flush_failed { count, err }`
- `audit.application_flush_failed { count, err }`

**No retry** — audit is best-effort; lost is fine, no unbounded queue.

**Graceful shutdown**:

```ts
// server bootstrap (apps/server/src/index.ts):
process.on("SIGTERM", async () => {
  await taskOrchestrator.shutdown(); // internally calls compactionAuditService.close()
  // close() = clear timer + await in-flight flush + final flush to drain buffer
  server.close();
  process.exit(0);
});
```

Without this, events in the buffer (< 200ms window) are lost on SIGTERM. Worker (BullMQ) side similar: `worker.ts`
SIGTERM handler calls `closeCompactionWorkerAudit()`.

**Performance**: single round 5-15 events × 100 rounds = 500-1500 events per task. Batched ↓ DB INSERTs to ~10-30
(10-50x savings).

See walkthrough doc §11 + unit tests at `packages/backend/src/services/__tests__/compaction-audit-service.test.ts` (9
test cases verifying fire-and-forget contract / batched flush timing / graceful shutdown / failure isolation).

---

## File Structure

```
@zapvol/backend/src/agent/compaction/
├── index.ts                # barrel + mental model doc
├── types.ts                # CompactionDeps + factory + state types
├── config.ts               # constants (BUFFER thresholds)
├── budget.ts               # BudgetPolicy + computeBudget
│
├── orchestrator.ts         # prepareRoundMessages + isRoundProtected
├── step-compactor.ts       # createStepCompactor (per-step C0-C6 main loop)
│
├── tool-compact.ts         # Ct main path + planToolCompaction (Ct/Cr shared planner)
├── tool-precompact.ts      # C2 hook (onToolCallFinish per-tool)
├── round-precompact.ts     # Cr offline producer (generateRoundSummary)
│
├── step-input.ts           # countCurrentStepInputTokens
├── offload.ts              # sandbox offload utilities
│
└── utils/
    ├── format.ts           # wrapTaskReminder
    ├── llm.ts              # tryStructuredWithFallback
    ├── messages.ts         # toModelMessages + mergeConsecutiveSameRole
    ├── model-to-ui.ts      # ModelMessage → UIMessage reverse conversion
    └── text.ts             # stringifyValue / truncateHead
```

Entry signatures:

```ts
prepareRoundMessages(messages, compactionMap, deps, checkpoint?) → PrepareRoundMessagesResult
   PrepareRoundMessagesResult.setupCompactedRounds: { summarized: string[]; dropped: string[] }
   (assistantId lists used by finalizeRound to write the boundary)

findLastCompactBoundary(messages) → CompactBoundaryMetadata | null
   reverse scan returning the most recent meta=compact_boundary message's metadata

createStepCompactor(deps, summarizedRoundCount, roundReplacements, protectedFromIndex?, inProgressSeed?)
  → { apply, toolMap, roundCompactedCount, activatedExtraRounds,
      activatedRoundReplacements, compactedToolIds, serializedToolCompactions }

createOnToolCallFinish(deps, toolMap) → (event: OnToolCallFinishEvent) => Promise<void>

generateRoundSummary(deps, round) → MessageCompaction | null
```

Repository layer adds `appendCompactBoundary(taskId, metadata, currentMessageCount)`, invoked by `finalizeRound` at
round end when `newBoundary` is non-null. `getMessages` (UI path) defaults to `WHERE role != 'meta'`; `loadAllMessages`
(backend path) returns the full set.
