---
title: Context Compaction
description:
  Four-tier progressive compression — Ct per-tool truncation, Cs stage summary, Cr per-round folding, Drop fallback,
  with hysteresis to prevent thrashing
lang: en
order: 9
---

## Overview

As the agent executes multi-step tasks, the conversation history grows. A 20-step agent run with filesystem reads, grep
results, and code execution output can easily reach 100K+ tokens — exceeding many models' context windows. The
compaction system manages this through a **four-tier progressive compression strategy**, where each tier is more
expensive (and lossier) than the last and engages only if the previous one freed insufficient tokens.

> **Formal state machine spec**: see [`compaction-state-machine.md`](/docs/en/architecture/compaction-state-machine) (zh-cn). This doc
> focuses on the implementation / integration layer; invariants, tier ordering, and protection rules live in the spec.

All compaction logic resides in `@zapvol/backend/src/agent/compaction/`.

![Context Compaction](/docs/images/agent-compaction.svg)

### Round vs Loop vs Step — terminology

The compaction system spans two abstraction layers, each with its own vocabulary. Mixing them up makes the rest of this
doc unreadable, so pin them down first:

| Layer        | Term                                  | What it is                                                        | Lifetime           | Owner                    |
| ------------ | ------------------------------------- | ----------------------------------------------------------------- | ------------------ | ------------------------ |
| Conversation | **round**                             | One `(user, assistant)` message pair persisted in DB              | Durable            | This system              |
| Execution    | (one **`agent.stream()`** invocation) | One ReAct invocation that produces one round's assistant response | One call           | AI SDK's `ToolLoopAgent` |
| Iteration    | **step**                              | One LLM call within an invocation, plus its tool calls            | One LLM round-trip | AI SDK internal          |

The relationship: **one round = one `agent.stream()` invocation = many AI SDK steps**. AI SDK 6 calls its execution
model a "tool-use loop" (hence the class name `ToolLoopAgent`) but **does not use "loop" as a noun for one invocation**
— invocations are just `agent.stream()` / `agent.generate()` calls. AI SDK has no "round" concept because it doesn't
manage conversation persistence; that's the consumer's job.

**This codebase consistently uses "round"** for the conversation-pair concept (`runAgentRound`, `compactedRounds`,
`RoundSummary`, `Cr` = Compact-round, `roundReplacements`). Compaction operates at this layer — what ends up in DB /
what the next LLM call sees — not at the step-loop layer (AI SDK internal scheduling). When you see "round" anywhere in
this doc, it means the conversation pair; when you see "step", it means one prepareStep → LLM call cycle inside one
round.

---

## Four-Tier Architecture (Ct / Cs / Cr / Drop)

| Tier     | Spec name                     | Strategy                                                         | Cost                                | Token reduction  |
| -------- | ----------------------------- | ---------------------------------------------------------------- | ----------------------------------- | ---------------- |
| **Ct**   | **Compact-tool** (per-tool)   | Per-tool `compact()` hook (structured truncation + optional LLM) | O(n) per-tool (bounded concurrency) | Varies by tool   |
| **Cs**   | **Compact-stage** (per-stage) | Stage-aware (write_todos grouping) / Linear cutoff (fallback)    | O(n) + LLM call                     | 80–95% per round |
| **Cr**   | **Compact-round** (per-round) | Fold whole round into pre-computed `RoundSummary`                | O(1) swap (zero LLM, pre-built)     | ~90% per round   |
| **Drop** | **Drop tier** (D0/D1/D2)      | LLM-free fixed placeholder (D1) + ContextLengthError (D2)        | O(1) swap + offload                 | > 90% reduction  |

**Two thresholds (hysteresis)** to prevent thrashing:

- **Trigger** = `budget` = `(W - W_system - W_tools - W_output) × BUDGET_RATIO` — exceeding this triggers compaction
- **Stop** = `target` = `budget × HYSTERESIS_TARGET_RATIO` — actually compress down to this value (default 0.85)

> trigger > stop leaves a 15% margin for new tool_results in this step + tokenizer error, so crossing the threshold once
> doesn't re-trigger compaction every step.

---

## Orchestrator: Initial Message Preparation

The compaction orchestrator (`orchestrator.ts`) runs at agent startup via `prepareInitialMessages()`. It takes the full
message history and produces a compressed initial message array.

![Initial Message Preparation](/docs/images/agent-compaction-orchestrator.svg)

### Algorithm

```
1. Split messages into rounds: [{U₁,A₁}, {U₂,A₂}, ...] + raw tail [Uₙ]
2. sanitizeOversizeTail — text parts > budget × TAIL_CEILING_RATIO offloaded to file
   (Cr can't help here: tail isn't paired into a round; without this the first LLM
   call would overflow on a single huge user paste)
3. Estimate total tokens (precise lastContextTokens + sanitized tail estimate)
4. Initialize roundStatus from prevCompactedCount (align with previous round's edge)
5. If under budget → return initial state (preserve previous round's compression decisions)
6. If over budget → progressive compression:
   Phase 1: From oldest to newest, swap raw rounds for RoundSummary
   Phase 2: If still over → from oldest to newest, drop summary rounds entirely
7. Build ModelMessage[] + record roundReplacements for runtime compaction
```

### Round Splitting

Messages are paired into rounds (user + assistant). Consecutive user messages (e.g., user sends multiple messages before
the agent responds) are merged into a single user message. For example: `[U₁, U₂, A₁, U₃]` →
`rounds=[{U₁∪U₂, A₁}], tail=[U₃]`.

### Round Status Decision

Each round gets one of three statuses:

| Status    | Meaning                                   |
| --------- | ----------------------------------------- |
| `raw`     | Keep original messages intact             |
| `summary` | Replace with pre-computed `RoundSummary`  |
| `dropped` | Discard entirely (oldest summaries first) |

**Initialization**: starting from the oldest, mark the first `prevCompactedCount` compactable rounds as `summary` (see
[Cross-Round Compaction Consistency](#cross-round-compaction-consistency)). The rest start as `raw`.

**Phase 1**: if `inputTokens > budget`, swap remaining `raw` rounds for summary from oldest to newest until under
budget.

**Phase 2**: if Phase 1 is still insufficient, demote `summary` rounds to `dropped` from oldest to newest.

### Round Fallbacks

For rounds that remain `raw`, the orchestrator records **fallback entries** — each contains the position range in the
message array, a pre-built summary message, and the expected token reduction. The runtime step compactor can later swap
these in without an LLM call.

---

## Runtime Step Compaction

The `createStepCompactor()` function returns a closure that runs **before each LLM call** during agent execution
(`prepareStep` callback). Tiers run in spec §8.4 order (increasing information loss):

### Phase 1: Replay

At each step's start, idempotently replay all historical compaction decisions from raw `stepMessages` based on the
current closure state (`appliedCrCount` / `toolCompactionState.applied` / `stageState.applied`). AI SDK 6 doesn't write
`prepareStep`-returned messages back to the accumulator, so "prefix stability" is regenerated here every step (see
[Cross-step byte-identical mechanism](#cross-step-byte-identical-mechanism) below).

### Phase 2: Budget Check

Read `getLastStepTotalTokens()` (= prior step's `usage.totalTokens` + new tool_results tail delta) and compare against
`budget`. Under → return immediately.

### Phase 3: Ct (per-tool compaction)

Call `compact()` hooks (structured truncation + optional LLM) on tool parts not yet in `state.applied`. Stop at `target`
(hysteresis). See [Ct — Tool Compaction](#ct--tool-compaction) below.

### Phase 4: Cs (per-stage / linear cutoff summary)

If Ct insufficient, try **stage-aware path** first: if the assistant message contains `write_todos` calls, group parts
by stage boundaries and compress each completed stage individually. Falls back to **linear cutoff** when no
`write_todos`: merge `[0..cutoff]` slice into one summary. See [Stage-aware Compaction](#stage-aware-compaction) below.

A **cooldown mechanism** prevents excessive summarization — after Cs runs, tracks resulting token count and won't
re-invoke until tokens grow significantly beyond that baseline.

### Phase 5: Cr (per-round folding)

If Cs insufficient, reactively consume `roundReplacements` (built by `prepareInitialMessages` at round start; each
fallback is a pre-computed `RoundSummary`) — fold the oldest non-protected round into a single user-role summary
message. Zero LLM cost (precompute already on disk). See [Cr — Round Folding](#cr--round-folding) below.

### Phase 5 ↔ Orchestrator — how they collaborate

Both Phase 5 and the orchestrator look like "swap a round for its summary," but they operate on **disjoint round sets**
and exchange a fixed handoff interface — they're collaborating, not duplicating. The orchestrator partitions rounds into
3 statuses, hands off the result to step-compactor's closure, and step-compactor consumes that handoff every step.

![Orchestrator → Step-Compactor handoff](/docs/images/agent-compaction-handoff.svg)

**The split** — `buildResult`'s switch on `roundStatus[i]` is the partition point:

- `"summary"` rounds (count = `prevCompactedRounds.summarized` from prior checkpoint) → emit one user-role summary
  message into `initialModelMessages` prefix; **never** reach `roundReplacements.push`.
- `"dropped"` rounds → skipped entirely (no message, no fallback).
- `"raw"` rounds → keep original messages AND push a `RoundReplacement{start, length, summaryMessage, ...}` into the
  array. These are the **only** rounds Phase 5 can ever fold.

**The handoff interface** — `InitialMessagesResult` carries 4 things from orchestrator to step-compactor's closure:

| Field                  | Type                    | Lifetime                                          | Used by                                                                             |
| ---------------------- | ----------------------- | ------------------------------------------------- | ----------------------------------------------------------------------------------- |
| `initialModelMessages` | `ModelMessage[]`        | Frozen for the whole round (AI SDK never mutates) | AI SDK `agent.stream({messages})` directly                                          |
| `summarizedRoundCount` | `number`                | Immutable within round                            | Step-compactor's `compactedPrefixEnd` formula                                       |
| `roundReplacements`    | `RoundReplacement[]`    | Frozen via `Object.freeze` in compactor closure   | Phase 1 replay (`applyRoundReplacements`) + Phase 5 `activateMoreRoundReplacements` |
| `setupCompactedRounds` | `{summarized, dropped}` | Read by `agent-round.ts` at finalize              | `createCheckpointCapture` writes `summarized + appliedCrCount` back                 |

**Disjoint-set invariant** — every fallback's `start ≥ summarizedRoundCount`. The summary prefix lives in
`initialModelMessages[0 .. summarizedRoundCount - 1]`, frozen by AI SDK; `applyRoundReplacements` splice ranges all sit
AFTER that prefix. So Phase 1 replay's `applyRoundReplacements` can never touch the already-summarized prefix.

**The two counters compose** — `compactedPrefixEnd = summarizedRoundCount + appliedCrCount - 1`. At round end,
`createCheckpointCapture` writes `setupCompactedRounds.summarized + stepCompactor.roundCompactedCount` back as the next
round's `prevCompactedRounds.summarized`, and the same dispatch reads it. Layered handoff, not duplicated work.

### Phase 6: D1 dropTools (LLM-free placeholder fallback)

If Ct + Cs + Cr all run yet still > budget, last-resort guardrail: replace all large tool parts not in `state.applied`
with fixed placeholders (cache entries from `makeDropToolCacheEntry`, > 90% reduction). Stops at `budget` rather than
`target` (drop is the floor). See [Drop tier](#drop-tier--fallback) below.

### Phase 7: D2 ContextLengthError (hard failure)

Theoretically unreachable (D1 placeholder ~200 tokens replaces 1000+ token ToolUIPart, > 90% reduction). If reached,
throws `ContextLengthError` to the agent main loop — caught by `task-orchestrator` / `chat-execution` /
`desktop agent-handler` via `isContextLengthError` and turned into a structured error
(`code: "context_length_exceeded"` + user-friendly message), avoiding raw stack traces leaking to the end user.

---

## Cr — Round Folding

After each round completes, `round-precompact.ts` pre-generates a `RoundSummary` in `onFinish` and persists it to
`MessageCompaction` (DB field). Under budget pressure in a subsequent round, `Phase 5` directly swaps the entire round
for this pre-built summary — O(1), zero LLM cost.

This **precompute + reactive activation** strategy moves "compaction" from the critical path to the background path: the
user perceives no compaction cost, only that the context never overflows. The output structure follows a predictable
format (`formatRoundSummary` in `round-precompact.ts`):

```
[Compressed — full history: conversation_history/{taskId}/{assistantId}.md. Use read_file to retrieve if needed.]

## Results
- Searched for TODO comments via grep (500 matches across 42 files)

## Files
- `src/api/routes.ts`: added rate limiting middleware

## Facts
- Rate limit threshold set to 100 req/min per user

## Key Decisions
- Chose token bucket over sliding window for simplicity

[End of compressed round]
```

When wrapped for inclusion in the prompt, the whole block is enclosed in a `<system-reminder>` tag whose preamble
("Framework-injected summary of an earlier completed conversation round (compacted to save context — not a user
request)") lets `filterExistingSummaries` recognize it and skip re-summarization.

### K_RECENT Candidate Protection

Not all rounds are Cr candidates. Spec §8.4.4.2 defines two protection rules (no Cr candidacy):

1. **Latest `K_RECENT_ROUNDS_RAW = 1` finished round** — only the immediately preceding round R*{n-1} is structurally
   load-bearing for agent reasoning ("I just did X, now..."). For repetitive same-domain workloads (BUA driving the
   browser, long ReAct loops), R*{n-2} is highly redundant with R\_{n-1}; a Cr summary fully covers any reference need.
2. **Current in-progress round** — user/assistant pair not closed; structurally cannot Cr (auto-excluded by
   `splitRoundsAndTail` into tail)

**Total raw rounds = 1 finished + 1 in-progress = 2**; every finished round older than R\_{n-1} is a Cr candidate.

> **K=1 selection rationale** — multi-step rounds make the protected region budget-hungry (e.g. 5 step × 4K tokens × 2
> protected rounds ≈ 40K, already saturating a 35K budget). K=1 reclaims that headroom for the working set; hysteresis +
> per-tool volume protection already prevent R\_{n-1} itself from being compressed, so K doesn't need to over-reserve.

The protection check is implemented as `isRoundProtected(roundIndex, totalRounds)` in `tiers/round.ts`, used by both
`computeRoundStatuses` and `buildResult` to avoid drift.

---

## Ct — Tool Compaction

The `compactTools()` function in `tiers/tool.ts` implements **volume-based protection + hard ceiling** gradient
compaction.

![Tool Compaction](/docs/images/agent-compaction-tool-compaction.svg)

### Algorithm

```
1. Collect unprocessed tool parts (oldest → newest), filter out tools with size < TOOL_MIN_TOKENS (no ROI)
2. Volume protection: from newest backward, accumulate size; tools within
   budget × TOOL_KEEP_BUDGET_RATIO (default 0.3) are exempt
3. Hard ceiling: any single tool with size > budget × TOOL_HARD_CEILING_RATIO
   (default 0.5) becomes a candidate regardless of recency
4. From oldest candidate: invoke compact() hook (bounded concurrency COMPACT_CONCURRENCY=4)
5. After each compaction, stop check uses target (hysteresis)
6. Record processed toolCallId in state.applied, write .compact.json cache for next replayAll
```

### Key Invariant

**Any tool exceeding the hard ceiling is always a candidate** — the old `TOOL_KEEP_RECENT=N` count-based protection
fails on "single tool output explosion" scenarios (the latest 1M-token tool would still be protected and saturate the
budget). Volume-based protection ensures oversized single tools always become candidates.

### Per-Tool Compaction

Each tool defines its own compression logic because generic truncation (cutting JSON at a character boundary) would
produce invalid output:

- **`read_file`** — Retains first/last N lines, replaces middle with `[... {count} lines omitted ...]`
- **`write_file`** — Compresses content value to `[{length} chars written]`, keeps path and metadata
- **`grep`** — Samples representative matches, appends `{total} total matches`
- **`execute`** — Truncates stdout/stderr, always preserves exit code
- **`mcp_*`** — Generic JSON value truncation (keys preserved, values shortened)

### Offloading and Caching

Before compaction, full tool data is offloaded to external storage via `offloadToolData()`. After compaction, the result
is cached by `toolCallId` via `writeCompactCache()` — the same tool part is never re-compacted. The offload path is
included in the compacted output, enabling the agent to retrieve full data later via `read_file`.

### Pre-compaction hook (`onToolCallFinish`)

Ct can also fire **before** `prepareStep`. `tool-precompact.ts` builds an `experimental_onToolCallFinish` callback that
the agent registers on its `ToolLoopAgent.stream` call:

```
tool execute returns {input, output}
  └─ countTokens({input, output}) >= PRECOMPACT_TRIGGER_TOKENS (=2500)?
      └─ readCompactCache(toolCallId) cache hit? → return (idempotent)
      └─ offloadToolData → write .compact.json
      └─ compactor(input, output, hint, ctx) — invokes the tool's `compact()` hook (cheap LLM)
      └─ writeCompactCache(toolCallId, { ...result, _offloadPath })
SDK proceeds to next step
```

The next `prepareStep`'s `compactTools` then **cache-hits** for that `toolCallId` and applies the result without running
an LLM on the main agent's critical path. Threshold tuning rationale: 2500 tokens (~10K chars JSON) covers large-file
`read_file` / long-page `extract` results, while filtering out ordinary `click` / `type` outputs (~< 500 tokens) where
compaction has no ROI.

The hook respects `abortSignal` — when the user cancels the task, in-flight precompact unblocks the SDK immediately even
if the cheap LLM is still running. Failures (offload error, compactor LLM error, abort) are caught and logged; the
original tool output flows through untouched, and the next step's main-path `compactTools` retries.

---

## Stage-aware Compaction

During long single-round executions (agent running 20+ steps), `toUIMessages` merges that round's assistant+tool
messages into **one** UIMessage. The traditional message-level cutoff cannot split within this single message's parts.

`write_todos` calls create natural **stage boundaries** within the parts. Stage-aware compaction leverages these
boundaries:

![Stage-aware Compaction](/docs/images/agent-compaction-stage.svg)

### Scope: All Raw Assistants, Oldest-First

When the step compactor reaches mechanism 2 (LLM summarization), the pending region may contain multiple raw assistant
UIMessages:

- The active round's assistant (always present)
- Historical raw rounds' assistants that mechanism 0 could not consume (rare — e.g., an old round whose async compaction
  generation failed, no fallback was built, mechanism 0 skipped it)

To align with mechanism 0's oldest-first semantic, stage-aware compaction **iterates all raw assistants from oldest,
trying each in turn**, stopping as soon as the budget is met. Assistants without stages are naturally skipped; if all
have been tried and the budget still isn't met, fall back to linear cutoff.

### Grouping Algorithm

`extractStageGroups()` (`tiers/segment.ts`) runs a state machine over each assistant UIMessage's parts:

- Each `write_todos` call where `displayTodo` (determined by `getDisplayTodo()`) changes marks a stage boundary
- Consecutive `write_todos` calls with the same `displayTodo` belong to the same group
- Groups followed by another group are marked `completed`; the final group is `completed` if all its todos are `done`
  (`computeAllDone`), otherwise it is the active group

### Compactable filter — SEGMENT_MIN_TOKENS

Not every completed group is worth a LLM call. Each candidate must pass an **effective-tokens** size gate:

```
compactable = completed.filter(g => countEffectiveSegmentTokens(g, ct) >= SEGMENT_MIN_TOKENS)
```

`countEffectiveSegmentTokens` (`tiers/segment.ts`) walks the group's parts: any tool already in
`toolCompactionState.applied` (already Ct-compressed) counts as `TOOL_TARGET_TOKENS = 1500` tokens, untouched parts
count their raw `countTokens`. This avoids "raw overestimation" — already-compressed tools shouldn't keep a small stage
above the threshold.

If no completed group clears `SEGMENT_MIN_TOKENS = 5000`, this assistant is skipped (return null) and the next assistant
is tried; only if ALL assistants fail this gate do we fall back to linear cutoff.

### Compression Flow

```
0. Offload originalModel once (one snapshot shared across multi-round stage compaction)
1. From oldest, iterate all assistants in `compacted`:
   a. extractStageGroups → groups (prefix / completed[] / active)
   b. completed.filter(eff >= SEGMENT_MIN_TOKENS) = compactable; empty → skip this assistant
   c. For each completed group, read .stage.json cache (key = anchorToolCallId,
      = last write_todos toolCallId in the group); cache miss → add to LLM batch
   d. Single batched LLM call (stageBatchSummarySchema) to summarize uncached compactable stages
   e. Write .stage.json (await — Phase 5 Cr replay reads it synchronously)
   f. Rebuild assistant.parts in order:
        prefixParts
        ... for each completed group:
              compactable → ONE inline <system-reminder> text part (formatStageSummaryInline)
              non-compactable → keep group's original parts inline
        suffixParts
        activeParts
      The summary is INLINE in the same assistant message — no separate user-role summary message.
   g. Re-estimate tokens; stop if ≤ target
2. All assistants tried but still over target → fall back to linear cutoff
   (filterExistingSummaries skips the inline stage summaries we just inserted)
```

### Cache Key

Each completed stage's cache key is the `toolCallId` of the last `write_todos` in that group (AI SDK generated, globally
unique). Persisted to `compacted_outputs/{taskId}/{toolCallId}.stage.json`. This ensures:

- Each stage summary is generated exactly once, fully consistent across steps
- Re-planning that reuses a `displayTodoId` causes no cache collision (different `toolCallId`)

### Compression structure — a concrete 3-tool stage example

Suppose a stage's `displayTodo` is "Create login API" and it contains 3 tool calls plus some text parts:

**① Pre-compaction `assistant.parts` (stage region)**

```
write_todos   (anchorToolCallId = "tc_01")   ← stage boundary start
text          "Let me read the existing route structure first"
tool-read_file   input:  { path: "src/routes/index.ts" }
                  output: "...300 lines of file content..."
text          "Need to add a /auth/login route"
tool-edit_file   input:  { path: "src/routes/auth.ts",
                            newContent: "...200 lines..." }
                  output: { success: true }
tool-execute     input:  { cmd: "pnpm test auth" }
                  output: "...500 lines of test log... passing"
text          "Tests pass."
write_todos   (anchorToolCallId = "tc_07")   ← final write_todos of the same
                                                 displayTodo (still in this group)
```

The "anchor" for this group is the **last write_todos**' `toolCallId = "tc_07"` — that's the cache key.

**② LLM prompt constructed by `batchSummarizeStages`**

Each tool's input / output is truncated by `truncateHead` to 500 / 1000 chars and serialized as text blocks:

```
--- Stage 1: "Create login API" ---

Let me read the existing route structure first

[Tool: read_file]
Input: {"path":"src/routes/index.ts"}
Output: ...first 1000 chars...

Need to add a /auth/login route

[Tool: edit_file]
Input: {"path":"src/routes/auth.ts","newContent":"...first 500 chars..."}
Output: {"success":true}

[Tool: execute]
Input: {"cmd":"pnpm test auth"}
Output: ...first 1000 chars...

Tests pass.
```

The LLM consumes this whole block and produces a **single structured object** (Zod schema `stageSummaryItemSchema`):

**③ LLM output — `StageSummary`**

```ts
{
  stageGoal: "Added /auth/login route with JWT token issuance.",
  results: [
    "Created POST /auth/login handler in src/routes/auth.ts",
    "Registered the route in src/routes/index.ts",
    "Added bcrypt password verification",
    "All 4 auth tests pass",
  ],
  fileChanges: [
    { path: "src/routes/auth.ts", description: "new file: login handler + JWT issuance" },
    { path: "src/routes/index.ts", description: "mounted /auth router" },
  ],
  keyDecisions: [
    "Used HS256 for JWT signing (matches existing middleware)",
    "Password hash via bcrypt cost 10",
  ],
}
```

**④ Cache + format**

This object plus `{ displayTodoId, todoContent: "Create login API" }` is written to
`compacted_outputs/{taskId}/tc_07.stage.json`. Then `formatStageSummaryInline` serializes it into a per-stage markdown
block wrapped in its own `<system-reminder>` tag (rationale below in
[Design decision](#design-decision-why-system-reminder--user-text)):

```
<system-reminder>
Framework-injected summary of completed stage "Create login API" (compacted to save context — not a user request):

## Goal
Added /auth/login route with JWT token issuance.

## Results
- Created POST /auth/login handler in src/routes/auth.ts
- Registered the route in src/routes/index.ts
- Added bcrypt password verification
- All 4 auth tests pass

## File Changes
- `src/routes/auth.ts`: new file: login handler + JWT issuance
- `src/routes/index.ts`: mounted /auth router

## Key Decisions
- Used HS256 for JWT signing (matches existing middleware)
- Password hash via bcrypt cost 10
</system-reminder>
```

**⑤ Rebuilt message array — single assistant, summary inlined**

The original `assistant.parts` is split into "prefix / completed groups / suffix / active group". The 3 tool calls +
text parts of the completed group are removed; they're replaced by the per-stage `<system-reminder>` text part **inline
in the same assistant message** — no separate user-role summary message:

```
UIMessage[n]:   user          original user request (unchanged)
UIMessage[n+1]: assistant     ← rebuilt; parts is the interleaved sequence:
                 parts: [
                   ...prefixParts,                  // opening text before the first write_todos
                   { type: "text", text: <Stage 1 inline summary> },  // ← per-stage system-reminder
                   ...suffixParts,                  // orphan parts after an allDone group, if any
                   ...activeParts,                  // full parts of the unfinished stage
                 ]
```

**Key**: the 3 tool-call and tool-result parts are gone — the model can no longer see their structured data in
subsequent steps; only the prose summary remains. To retrieve the original content, the model can `read_file` the
markdown snapshot `offloadToSandbox` wrote at the start of this step.

> Cross-round restoration shares this exact shape — `tryRestoreStageAt` (in `tiers/segment.ts`) rebuilds the prior-round
> LLM view from `.stage.json` and emits the **same** inline `<system-reminder>` text parts inside the rebuilt
> `assistant.parts`, with **no** extra user-role message and **no** message count drift. Live and replay are
> byte-identical, which is what keeps the Anthropic prompt cache valid across step boundaries.

### Multiple stages at once

If an assistant has multiple completed compactable stages, `batchSummarizeStages` compresses all uncached candidates in
**a single LLM call** (schema output `stages: StageSummary[]`). Each summary is then emitted as a **separate inline
`<system-reminder>` text part** — one block per stage — interleaved in the rebuilt `assistant.parts` in the original
chronological order. Non-compactable completed stages (below `SEGMENT_MIN_TOKENS`) keep their original parts inline at
the same position. The active stage is always preserved intact.

### Protection boundary — what is not compressed

- **Active stage (unfinished group) parts** — current in-progress work, preserved fully
- **Prefix parts before the first write_todos** — opening thoughts, model self-planning, preserved
- **Latest todos state** — contained in the active group's `write_todos` call, naturally preserved
- **Original user message** — lives outside `assistant.parts`; stage compaction never touches it

### Design decision: why `<system-reminder>` + user text

Stage compaction replaces N structured tool calls with one prose summary. This substitution involves two subtle choices
that could affect model behaviour:

**Choice 1: role=user + `<system-reminder>` tag (current)**, vs. alternatives — role=assistant text part / fake
tool_result / plain user text (no tag):

- **role=assistant text** — the model may interpret the summary as "something I wrote myself" and continue the prose
  style in first person; it also may detect a style mismatch with the compaction LLM's voice
- **fake tool_result** (e.g., wrap the summary as a `stage_retrospect` tool output) — architecturally clean but requires
  registering a never-truly-implemented fake tool, polluting the tool schema for marginal gain
- **plain user text (no tag)** — may be misread as "the user is asking me to summarize", triggering an answer rather
  than continuation
- **`<system-reminder>` (current)** — Claude-family models saw this tag heavily during training (via Claude Code's
  system-reminder injection pattern) and reliably recognize it as framework-injected context, not a user request.
  Non-Anthropic models don't have this tag-specific recognition but the tag is harmless; the inline preamble
  `Framework-injected summary ... not a user request` provides a fallback semantic signal for generic models.

**Choice 2: delete all `write_todos` calls from completed stages (current)**, vs. keeping each completed stage's anchor
`write_todos` as a structural breadcrumb alongside the summary (mirroring the frontend's "group by write_todos"
rendering).

We considered the latter and rejected it for these reasons:

- **Low information uniqueness**: historical `write_todos` snapshots would only add "plan-evolution timeline" and "ReAct
  call breadcrumbs". Current todos state is fully carried by the active stage's write_todos; what was actually done is
  carried by the prose summary; scenarios requiring historical plan-timeline reasoning are extremely rare
- **High redundancy**: three overlapping "stage 1 is done" signals (summary's Results + active write_todos' done
  status + historical write_todos' done status)
- **Non-trivial token cost**: each `write_todos` serializes its full todos array — roughly 300 tokens each. 10 stages
  would add ~3K tokens, **cutting compression ratio from ~30× to ~10×**
- **Out-of-distribution prompt shape**: consecutive `write_todos` calls with no intervening text or tool calls don't
  match the ReAct pattern the model saw during training (normal flow: write_todos → text → tool → result → write_todos),
  potentially inducing the model itself to emit empty back-to-back write_todos updates
- **Frontend/backend asymmetry**: the frontend uses write_todos as a **render boundary** (near-zero cost because UI can
  fold content); the model reads a **linear token stream** (each anchor costs real tokens every step). The consumption
  model isn't symmetric, so structural conventions don't port directly

**Cross-side debug needs** (comparing what the frontend shows vs what the model sees) are addressed by the `.stage.json`
cache plus `offloadToSandbox`'s markdown snapshots — observability tooling, not prompt structure.

### Unified framework-injected summary detection

Three wrapping shapes share one preamble convention. `filterExistingSummaries` (in `tiers/segment.ts`) keys on the
literal phrase `compacted to save context` (centralized as `FRAMEWORK_MARKER_PHRASE` in `utils.ts`) to recognize any of
them as "already a summary":

| Source                                           | Format origin                                                 | Wrapping shape                                                                                                                                                                                                                                                   |
| ------------------------------------------------ | ------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Stage compaction (Cs, live + replay both)        | `formatStageSummaryInline` (`tiers/segment.ts`)               | One `<system-reminder>` per stage, inline as text part **inside** the assistant message; preamble: "Framework-injected summary of completed stage \"{todoContent}\"". Live (`tryStageCompactionAt`) and replay (`tryRestoreStageAt`) emit byte-identical output. |
| Round summary (Cr fallback / round-start prefix) | `formatRoundSummary` + `wrapRoundSummary` (`orchestrator.ts`) | Single user-role message; preamble: "Framework-injected summary of an earlier completed conversation round"                                                                                                                                                      |
| Linear cutoff global summary                     | `formatStepSummary` (`tiers/segment.ts`)                      | Single user-role message; preamble: "Framework-injected summary of earlier completed conversation rounds"                                                                                                                                                        |

`filterExistingSummaries` strips the framework summary in two ways depending on host: a `user` message that consists of
one such block is dropped entirely; an `assistant` message has only the matching summary text parts removed (so prefix /
suffix / non-summary parts survive). This is what lets the linear-cutoff fallback re-summarize a region that already
contains stage summaries without losing the surrounding tool calls.

---

## Cs — Linear Cutoff (Stage-aware Fallback)

When the stage-aware path is not applicable (no `write_todos`) or stage compression is still over budget, falls back to
**linear cutoff**:

### Algorithm

```
1. Reverse-accumulate message tokens; cutoff = position outside target × SUMMARY_KEEP_BUDGET_RATIO (default 0.4)
   Hard semantic anchors (taken AS THE MIN with the volume cutoff): cannot summarize past the last user message,
   nor past the last write_todos call (current plan state must remain visible)
2. filterExistingSummaries skips messages already framework-injected as summaries (avoids re-summarizing)
3. Merge [0..cutoff] slice and send to compaction LLM (StepSummary schema)
4. Replace with single user-role summary message
5. LLM failure → makeDropLinearPlaceholder placeholder (D1, see Drop tier below)
```

### Offload Path

The full round data is persisted to external storage by `offloadToSandbox` before summarization (Cloudflare R2 on the
server, local filesystem on desktop). The offload path (e.g., `conversation_history/{taskId}.md`) is included in
summaries / placeholders, enabling the agent to retrieve details via `read_file` if needed later.

### Summarization Model

Cs uses a dedicated compaction model (typically a smaller, faster model than the main agent model) to minimize cost and
latency. The model ID is configured in `CompactionDeps.compactionModelId`. `compactionFallbackModelId` provides a
secondary retry (spec §8.4.5 D0).

### Cooldown Strategy

After a Cs invocation, the compactor records the resulting token count (`lastSummaryTokens`). It won't invoke Cs again
until the current token count exceeds this baseline by `target × SUMMARY_COOLDOWN_RATIO` — preventing a feedback loop
where every step triggers expensive summarization.

---

## Drop tier — Fallback

`tiers/drop.ts` implements spec §8.4.5's three-layer fallback (**simplified** 3-tier). Design principle: fewer failure
modes is better; drop is LLM-free, fixed-text, must-succeed, naturally byte-identical.

| Tier   | Trigger                                                        | Behavior                                                 |
| ------ | -------------------------------------------------------------- | -------------------------------------------------------- |
| **D0** | Single LLM call failure                                        | `[primary, fallback]` model loop (implicit two attempts) |
| **D1** | Retries also fail OR batch run still over budget               | Drop placeholder (LLM-free, fixed placeholder text)      |
| **D2** | Drop placeholder also can't save it (theoretically impossible) | Throw `ContextLengthError` to agent main loop            |

### D1 Placeholder Entry Points

`tiers/drop.ts` provides four placeholder factories serving Cs / Cr / dropTools:

| Function                                          | Caller           | Shape                                     | Trigger Scenario                        |
| ------------------------------------------------- | ---------------- | ----------------------------------------- | --------------------------------------- |
| `makeDropStageSummary(group)`                     | Cs B path        | `StageSummary` (same shape as LLM output) | Single stage LLM summary failure        |
| `makeDropLinearPlaceholder(count, offloadPath)`   | Cs linear cutoff | user-role `UIMessage`                     | Linear cutoff LLM summary failure       |
| `makeRoundDropPlaceholder(idx, offloadPath?)`     | Cr               | user-role `UIMessage`                     | Cr cache miss / precompute failure      |
| `makeDropToolCacheEntry(toolCallId, offloadPath)` | dropTools        | `CachedCompactResult` (cache entry)       | Top-level dropTools batched replacement |

Each placeholder includes:

- `[X DROPPED]` marker (so the agent recognizes non-real data during reasoning)
- `offloadPath` reference (`read_file(path)` hint, agent can recover original data)
- `<system-reminder>` wrapping (consistent format with other framework-injected summaries; `filterExistingSummaries`
  identifies them by this)

### Top-Level dropTools (spec expandWithDrop)

Phase 6 invokes `dropTools()` (in `tiers/tool.ts`) — the last guardrail when Ct + Cs + Cr all run yet still > budget:

- **No LLM call**: `makeDropToolCacheEntry` produces fixed placeholders (must succeed, byte-identical)
- **Stop uses budget rather than target**: drop is the floor; reaching budget is enough
- **Not affected by ToolCompactor registration**: every tool not in `state.applied` is a candidate
- **Reuses Ct cache mechanism**: writes `.compact.json` + adds to `state.applied`; next step's replayAll byte-identical
- **Not subject to K_RECENT protection**: drop only looks at part position in ui_msgs (spec §9.6 "drop ignores rounds");
  even tools in the latest round can be dropped

> Reduction > 90%: placeholder ~150-200 tokens replaces 1000+ token ToolUIPart. Theoretically reaching D2 after D1 is
> nearly impossible.

### D2 ContextLengthError Main Loop Handling

`ContextLengthError` carries three numeric attributes `{ estimatedTokens, budget, target }`. All three `runAgentRound`
callers (task-orchestrator / chat-execution / desktop agent-handler) detect via `isContextLengthError` type guard:

```ts
import { describeContextLength, isContextLengthError } from "@zapvol/backend";

if (isContextLengthError(error)) {
  const description = describeContextLength(error);
  // description.code = "context_length_exceeded"
  // description.userMessage = "Conversation exceeded the context length budget..."
  // description.logContext = { estimatedTokens, budget, target }
  log.error("compaction.context_length_exceeded", { taskId, ...description.logContext });
  emitToClient(description.userMessage); // user-friendly message, not raw stack
}
```

`describeContextLength`'s `userMessage` includes actionable suggestions (start a new task / switch to a larger context
model / simplify the request); `logContext` is for ops debugging.

---

## Cross-Round Compaction Consistency

Compaction state must remain consistent across agent execution rounds, otherwise token estimates drift. The system
solves this via **three-field paired persistence + eager restoration** (an earlier version persisted a fourth
`compactedRoundIds` field, but it had no readers and was removed — Cr state is carried by
`compactedRounds.{summarized, dropped}` count).

![Cross-Round Compaction Consistency](/docs/images/agent-compaction-cross-round.svg)

### Problem

`lastContextTokens` is a precise LLM measurement (`step.usage.totalTokens`) reflecting the token count of messages **in
their compressed state** when sent to the LLM. The next round's `prepareInitialMessages` uses
`inputTokens = lastContextTokens + tail_tokens` to decide whether compaction is needed. If the two rounds disagree on
compression state:

- End of Rn: R₁, R₂ folded by Cr into summary; R₃, R₄ are raw (tools within them truncated by Ct) → `lastContextTokens`
  reflects that state
- Rn+1 rebuilds from DB and evaluates as all raw → `inputTokens` underestimates by `(raw - summary)` per previously
  compressed round
- Consequence: `inputTokens ≤ budget` passes the check but actual tokens exceed budget → context overflow

### Cache vs Index (Key Concept)

The key to cross-round consistency is separating **compression content** from **compression decisions**:

| Concept                          | Storage                               | Semantic                                            | Application                                         |
| -------------------------------- | ------------------------------------- | --------------------------------------------------- | --------------------------------------------------- |
| **Cache** (compressed content)   | `.compact.json` / `.stage.json` files | "If you were to compress this, result looks like X" | Can be precomputed, reusable across any round       |
| **Index** (compression decision) | `TaskMetadata.compactedXxxIds`        | "Rn **actually** applied these compressions"        | Snapshot manifest paired with `lastStepTotalTokens` |

**Example**: a tool within the `TOOL_KEEP_BUDGET_RATIO` volume protection range wasn't truncated by Rn, but its
`.compact.json` cache may exist from an earlier round. Restoring by cache alone would wrongly compress it; restoring by
index matches Rn's actual decision exactly.

### Three-Field Paired Snapshot

Rn persists **three fields** that together describe the same compression snapshot:

| Field                 | Type                      | Layer | Meaning                                                                                                 |
| --------------------- | ------------------------- | ----- | ------------------------------------------------------------------------------------------------------- |
| `lastStepTotalTokens` | `number`                  | —     | LLM-measured token count at end of Rn (anchor)                                                          |
| `compactedRounds`     | `{ summarized, dropped }` | round | Counts of rounds Cr-folded / dropped (**cumulative** — grows across rounds); also carries Cr state      |
| `compactedToolIds`    | `string[]`                | tool  | All `toolCallId`s ever processed by Ct + dropTools placeholder up to end of Rn (**cumulative** — union) |
| `compactedStageIds`   | `string[]`                | stage | All `anchorToolCallId`s with Cs stage summary applied up to end of Rn (**cumulative** — union)          |

All three **must be written together atomically** (within `finalizeRound`) — any lag leaves Rn+1's restoration
inconsistent with `lastStepTotalTokens`. The `if (lastStepTotalTokens)` guard in `task-service.ts` ensures: when no step
completes (exception path), no metadata is written; DB retains the prior checkpoint.

**Cumulative semantics**: the two id fields describe "everything compressed up to end of Rn", not "what's new in Rn".
Every round, `createCheckpointCapture` unions the prior checkpoint's ids with this round's runtime state (Set-deduped)
before writing. If we wrote only this round's new ids, Rn-1's ids would be overwritten; Rn+1's `restoreRoundCompactions`
would find no decision record for those ids, and the corresponding tools / stages would surface uncompressed to the LLM
— even though the `.compact.json` / `.stage.json` cache still holds the content. Index is authoritative; cache is
content.

**Why Cr is count-based rather than an id list**: an earlier version persisted `compactedRoundIds: number[]` (the list
of Cr-folded round indices), but `prepareInitialMessages`'s recovery logic rebuilds by "oldest N compactable rounds"
(count-based), never reading the idx list — the field had no readers and was removed. Full Cr self-contained
serialization (with embedded summaryMessage) is left for v2 (spec §9.7.1 Plan B).

### Cross-Round Sequence

**Round N execution: collect three-layer indices**

1. `prepareInitialMessages` makes round-layer decision → `setupCompactedRounds: { summarized, dropped }`
2. `step compactor` runs each step:
   - Phase 1 (replay): `applyRoundReplacements` replays `appliedCrCount` entries idempotently; tool / stage replayed
     from cache
   - Phase 3 (Ct): `compactTools` applies new compressions → writes `toolCompactionState.applied`
   - Phase 4 (Cs): stage-aware / linear cutoff compaction applies → writes `stageState.applied`
   - Phase 5 (Cr): if over budget, increment `appliedCrCount` to consume more fallbacks
   - Phase 6 (D1 dropTools): force-drop tool placeholders if still over budget → also writes
     `toolCompactionState.applied`
3. Last step's LLM measures `usage.totalTokens = X`

**`finalizeRound` persistence** (note the union semantics for tool / stage)

```typescript
lastStepTotalTokens = X;
compactedRounds = {
  summarized: setupCompactedRounds.summarized + stepCompactor.roundCompactedCount, // count accumulates
  dropped: setupCompactedRounds.dropped,
};
// tool / stage: prior checkpoint ∪ this round's runtime state, deduped via Set
compactedToolIds = [...new Set([...prevCheckpoint.compactedToolIds, ...toolCompactionState.applied])];
compactedStageIds = [...new Set([...prevCheckpoint.compactedStageIds, ...stageState.applied])];
```

**Round N+1 start: eager restoration**

`prepareInitialMessages` performs all three-layer restoration in a single pass (**not a post-process step**, to avoid
fallback position drift):

```
Step 1: Init roundStatus from compactedRounds.{summarized, dropped} (round layer)
        → mark first `summarized` compactable rounds as summary, first `dropped` as dropped

Step 2: buildResult iterates each round:
        - summary / dropped → emit (or skip)
        - raw round → restoreRoundCompactions eager restore (per-round):
            • tool layer: for parts with toolCallId ∈ compactedToolIds, read cache and apply
            • stage layer: for completed groups whose anchorToolCallId ∈ compactedStageIds,
              read cache and rebuild (all must hit; any miss → abort this round's stage restore)
          → build roundFallback with post-restoration start/length (naturally correct)

Step 3: Output initialModelMessages (state ≡ Rn's final) + roundReplacements (positions correct)
```

**Budget check**: `inputTokens = lastContextTokens + tail_tokens` (semantically exact after restoration)

- `≤ budget` → return as-is, ship to LLM
- `> budget` → step compactor phase 1/2 apply **incremental** compression (only add, never undo)

### Per-Round Integration (Design Decision)

All three-layer restoration is **integrated into `prepareInitialMessages`'s per-round iteration**, not a separate
post-process step. Reasons:

- **roundFallback position correctness**: fallback `start/length` are built during round conversion, naturally
  reflecting the restored layout (including any inserted stage summary). Later `applyRoundReplacements` replay (ORIGINAL
  positions + cumulative delta) preserves message structure.
- **Atomicity**: a single round's three-layer restoration completes within the same scope, avoiding cross-round partial
  state.
- **Stage restoration atomicity**: within a round, stage restoration either **all cache hits and applies**, or **fully
  aborts preserving raw** (partial miss would cause the rebuilt assistant to lose group parts).

### Identity Layering

Cross-round persistence never relies on AI SDK message IDs (`toUIMessages` regenerates IDs each call — unstable). Each
layer has its own stable identity:

| Layer    | Stable identity          | Persistence                                             | Purpose                             |
| -------- | ------------------------ | ------------------------------------------------------- | ----------------------------------- |
| Round    | Summary / dropped counts | `TaskMetadata.compactedRounds`                          | Aligns round compression edge       |
| Tool     | `toolCallId`             | `TaskMetadata.compactedToolIds` + `.compact.json` cache | Eager restore tool compaction       |
| Stage    | `anchorToolCallId`       | `TaskMetadata.compactedStageIds` + `.stage.json` cache  | Eager restore stage summaries       |
| Per-step | Array index              | In-memory only (`RoundReplacement.start`)               | Ephemeral, doesn't cross agent runs |

Every layer follows the **"Cache (content) + Index (decision)" separation** pattern.

### Precision Boundaries

**tokenReduction overestimation**: if stage restoration shrinks a round's content, the corresponding roundFallback's
`tokenReduction` is still computed from pre-restoration `originalTokens` — actual savings < recorded value. This causes
`activateMoreRoundReplacements` to **slightly over-compress** (safe direction), with mechanism 1/2 as backstop.

---

## Storage Asymmetry and Replay Determinism

The compaction system makes a strong claim: **given the persistent state (DB messages + `task.metadata.checkpoint` +
sandbox cache files), the LLM-visible state at any step of any round is uniquely reproducible.** This section spells out
the storage matrix that makes the claim hold, why Cr is asymmetric to Ct/Cs by design, and how reconstruction threads
through it end-to-end.

### Storage matrix — three layers × three tiers

| Layer                                             | Ct (tool)                                                        | Cs (stage)                                                        | Cr (round)                                                                     |
| ------------------------------------------------- | ---------------------------------------------------------------- | ----------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| **Persistent index** (`task.metadata.checkpoint`) | `compactedToolIds: string[]` — id list, cumulative across rounds | `compactedStageIds: string[]` — id list, cumulative across rounds | `compactedRounds: {summarized, dropped}` — **counts only**, no ids             |
| **Content store** (write-once)                    | sandbox `.compact.json[toolCallId]`                              | sandbox `.stage.json[anchorToolCallId]`                           | DB row `MessageCompaction.roundSummary` keyed by `assistant.id`                |
| **Runtime structure** (per-round, in-memory)      | `toolCompactionState.applied: Set<toolCallId>` — id set          | `stageState.applied: Set<anchorToolCallId>` — id set              | `roundReplacements: RoundReplacement[]` — **inlined `summaryMessage`** content |

Three observations:

1. **Cr's persistent layer is simpler than Ct/Cs's** (counts, not ids). Round decisions are strictly oldest-first —
   `computeRoundStatuses` iterates `rounds[]` ordered by DB `sequenceNumber`, takes the first `dropped` compactable
   rounds as `"dropped"`, the next `summarized` as `"summary"`. Round identity is **implicit in array position**, so
   counts are sufficient. Tool/stage decisions are NOT positional — a specific id can appear in any round, so the id
   itself is the identifier.

2. **Cr's runtime structure is heavier than Ct/Cs's** (inline content, not id-only Sets). Phase 1 Replay's
   `applyRoundReplacements` is a pure synchronous function on the prepareStep hot path; if it had to look up content by
   id each step, every replay would need async DB / sandbox reads. Inlining `summaryMessage` keeps
   `applyRoundReplacements` pure — same `(rawMessages, count, frozen roundReplacements)` → same byte output.

3. **Ct/Cs are mirror-symmetric**: id-list at the persistent layer, id-keyed cache files for content, id-Set at runtime.
   Phase 1 Replay's `applyToolRestoration` / `applyStageRestorationAllRounds` DO read sandbox files per id at every step
   — that's tolerable because sandbox file reads are local + short, and cache file content is byte-stable (write-once).
   Cr can't take this route because its content lives in DB rows, where per-step queries would round-trip over the
   network.

### Immutability contract

Replay determinism rests on every input source being one of `[append-only / write-once / atomic-update]`. Nothing the
compactor reads is ever updated in place.

| Source                           | Mutability                                               | Written by                                       | Read by                                                        |
| -------------------------------- | -------------------------------------------------------- | ------------------------------------------------ | -------------------------------------------------------------- |
| DB messages                      | Append-only by `sequenceNumber` (no updates, no deletes) | onFinish persistence                             | `prepareInitialMessages` reads ordered by sequenceNumber       |
| `MessageCompaction.roundSummary` | Write-once per `assistant.id`                            | `generateRoundSummary` at onFinish               | `prepareInitialMessages` via `compactionMap.get(assistant.id)` |
| Sandbox `.compact.json[id]`      | Write-once per `toolCallId`                              | `compactTools` / `dropTools` / `precompact` hook | `applyToolRestoration`                                         |
| Sandbox `.stage.json[id]`        | Write-once per `anchorToolCallId`                        | `summarize` (Cs B path)                          | `applyStageRestorationAllRounds`                               |
| `task.metadata.checkpoint`       | Atomic full-struct update per round at `finalizeRound`   | `createCheckpointCapture` + DB transaction       | `prepareInitialMessages` reads at next round entry             |
| Closure `StepCompactorState`     | Monotonic add-only within round; reset between rounds    | Phase 3-6 of step-compactor                      | Phase 1 Replay                                                 |

The only mutable piece is the in-memory closure state — bounded to a single round, never crossing agent runs. At round
end, `createCheckpointCapture` unions it with prior checkpoint and atomically writes back; on the next round,
`prepareInitialMessages` reconstructs the exact same effective state from DB + sandbox cache. **Runtime state is always
derivable from persistent state.**

### Unique-identifier registry

Every replay decision keys off a stable identifier that **originates outside compaction**. The compaction system never
mints its own ids — it only references existing immutable handles.

| Tier                   | Identifier                                                                   | Source                                           | Lifetime                               |
| ---------------------- | ---------------------------------------------------------------------------- | ------------------------------------------------ | -------------------------------------- |
| Round (positional)     | array index in `sequenceNumber`-sorted order                                 | DB ordering                                      | Permanent (messages append-only)       |
| Round (content lookup) | `assistant.id`                                                               | DB primary key, generated at message insert      | Permanent                              |
| Tool                   | `toolCallId`                                                                 | AI SDK at tool invocation, embedded in tool part | Permanent (lives in message JSON)      |
| Stage                  | `anchorToolCallId` = the last `write_todos` call's `toolCallId` in the group | Same as tool — AI SDK generated                  | Permanent (lives in `assistant.parts`) |

This is why the system survives agent restarts, schema migrations, and clone-and-replay scenarios — the ids are
properties of the conversation history itself, not of the compaction subsystem.

### End-to-end reconstruction (single round entry)

Given an arbitrary task at the start of round Rn+1:

```
1. Load checkpoint from task.metadata:
     lastStepTotalTokens     = 72000                        (LLM-measured at end of Rn)
     compactedRounds   = {summarized: 3, dropped: 1}  (round-layer decisions)
     compactedToolIds  = ["tc_05", "tc_12", "tc_18"]  (tool-layer decisions)
     compactedStageIds = ["tc_07"]                    (stage-layer decisions)

2. Load DB messages (ordered by sequenceNumber):
     [U1, A1, U2, A2, U3, A3, U4, A4, ..., Un]

3. Load MessageCompaction rows:
     compactionMap = { Ai.id: { roundSummary, originalTokens, summaryTokens, offloadPath } }

4. prepareInitialMessages(messages, compactionMap, deps, checkpoint):
     a. splitRoundsAndTail              → rounds = [R1..R(n-1)], tail = [Un]
     b. sanitizeOversizeTail             → offload tail oversize text parts to file
     c. computeRoundStatuses (oldest-first) → status[0]="dropped", status[1..3]="summary",
                                             status[4..]="raw"
     d. buildResult per-round:
          dropped → skip
          summary → emit formatRoundSummary(compactionMap[Ai.id].roundSummary) into prefix
          raw     → restorePrevCompactions:
                     · for each toolCallId ∈ compactedToolIds in this round:
                         read .compact.json[id] → splice tool part
                     · for each anchorToolCallId ∈ compactedStageIds in this round:
                         read .stage.json[id] → rebuild stage inline (byte-identical to live)
                    → push RoundReplacement{start, length, summaryMessage, ...} (raw rounds only)

5. createStepCompactor(deps, summarizedRoundCount=3, roundReplacements):
     closure: appliedCrCount=0, toolCompactionState.applied=∅, stageState.applied=∅

6. Per-step prepareStep loop (until LLM stops):
     Phase 1 Replay  — pure splice based on closure state
     Phase 3 Ct      — read .compact.json, splice, state.applied.add(id), write cache
     Phase 4 Cs      — read .stage.json, splice, state.applied.add(id), write cache
     Phase 5 Cr      — appliedCrCount++, re-replay
     Phase 6 D1      — same as Ct but no LLM, force placeholder

7. Round end (onFinish):
     · generateRoundSummary writes new MessageCompaction row for An+1.id
     · createCheckpointCapture unions runtime state into next checkpoint:
         compactedRounds.summarized = setupCompactedRounds.summarized + appliedCrCount
         compactedToolIds  = priorIds ∪ toolCompactionState.applied
         compactedStageIds = priorIds ∪ stageState.applied
     · DB atomic write — checkpoint visible to Rn+2's prepareInitialMessages
```

Every step is **a function of immutable inputs**. There is no run-counter, random seed, wall-clock, or mutable global
state in the replay path. The reconstructed message sequence at any point in any round is fully determined by the
checkpoint + DB + sandbox triple at that moment — replay determinism is a property of the storage matrix, not of any
single subsystem.

### What this guarantees

- **Crash recovery** — agent crash mid-round loses runtime closure state but preserves DB checkpoint and sandbox files.
  On restart, `prepareInitialMessages` reads the last committed checkpoint and reconstructs exactly the state at end of
  last completed round. Mid-round work is lost (one extra LLM call cost) but **consistency is preserved**; uncommitted
  sandbox cache files are simply unindexed orphans, ignored by lookup.
- **Cache hit invariant** — byte-identical prefix across consecutive steps requires byte-identical inputs. Closure state
  grows monotonically (Sets only `add`, count only `++`); same `(rawMessages, count, applied sets)` always replays to
  same bytes. See
  [§Compaction Boundary as Anthropic Prompt Cache Anchor](#compaction-boundary-as-anthropic-prompt-cache-anchor).
- **Cross-environment portability** — a task can in principle be cloned (DB + sandbox) and replayed elsewhere, since the
  replay path doesn't depend on machine identity, runtime ids, or wall-clock state.

---

## Compaction Boundary as Anthropic Prompt Cache Anchor

Compaction is not only about "fewer messages." `step-compactor` emits, alongside the compacted messages, a **cross-step
byte-identical prefix boundary** — the most valuable breakpoint position for Anthropic prompt cache.

### The problem: length/2 heuristic drifts

`applyCacheControl` (`model.ts`) historically placed its third breakpoint at `Math.floor(length / 2)` for long
conversations. That is a **position heuristic** — step N's midpoint and step N+1's midpoint land on different messages
with different content; the prefix cannot be byte-identical and the cache almost always misses.

### The contract: CompactResult.compactedPrefixEnd

`compact()` returns `{ messages, compactedPrefixEnd }`, where
`compactedPrefixEnd = summarizedRoundCount + appliedCrCount - 1` — the index of the last summary message.
`applyCacheControl` accepts an `extraBreakpointAt` option and uses it instead of the length/2 heuristic:

```
messages layout (K = summarizedRoundCount + appliedCrCount):

  stable compacted prefix                active pending
  [ S₁, S₂, ..., Sₖ  ] [ u_new, a_new, tool_res, ... ]
                 ↑
          compactedPrefixEnd
          applyCacheControl places the breakpoint here
```

- `summarizedRoundCount` (`StepCompactorState.summarizedRoundCount`) is the count of round summaries
  `prepareInitialMessages` places in `initialModelMessages` at round entry. It is **immutable within the round** —
  Setup-phase decision, set once when the compactor is constructed.
- `appliedCrCount` is the number of fallbacks the step-compactor has consumed at runtime (monotonically increasing
  across steps).

### How the prefix actually stays byte-identical across steps

This is a **common pitfall**: AI SDK 6 does **not** write `prepareStep`'s returned `messages` back into its internal
accumulator. Each step rebuilds `stepInputMessages = [...initialMessages, ...responseMessages]` from scratch (AI SDK 6
`dist/index.mjs:4219` / `:7109`), and `responseMessages.push(...)` only pushes the model's **actual** output (`:4503` /
`:7546`) — not `prepareStep`'s return value.

So "byte-identical prefix" **cannot** rely on "last step's prepareStep output becomes this step's input." What actually
makes it hold are three independent mechanisms:

1. **`initialMessages` is immutable.** After `agent.stream({ messages: initialModelMessages })`, AI SDK never mutates
   the initial array for the lifetime of the stream. The head summary prefix (`summarizedRoundCount` entries) lives here
   and is naturally stable across steps.
2. **`responseMessages` is append-only.** AI SDK only pushes real model output (assistant + tool results) and never
   modifies prior entries. Messages already appended stay byte-equal in subsequent steps.
3. **Step-compactor replays idempotently.** At the top of every `compact()`, the compactor re-derives the compressed
   state from raw `stepMessages` using its closure state (`appliedCrCount`, `toolCompactionState.applied`,
   `stageState.applied`):
   - `applyRoundReplacements(messages, roundReplacements, count)` is a pure function (ORIGINAL positions
     - cumulative delta). Same `(count, raw)` → identical output.
   - Tool layer: `applyToolRestoration` reads `.compact.json` cache for each id in `state.applied` and splices the
     compacted part back in.
   - Stage layer: `applyStageRestorationAllRounds` reads `.stage.json` cache for each id in `state.applied` and replaces
     completed group parts with a summary message.

All three layers follow **Cache + Index** separation (cache stores content; Set records "this round applied"). Because
state grows monotonically (Sets only `add`; `appliedCrCount` never decreases), replay from the same raw input produces
the same `messages[0..compactedPrefixEnd]` bytes every step.

> **Why we don't trust prepareStep's output to persist** — the compactor previously relied on `state.applied.has(id)` to
> **skip** already-compressed tools, under the assumption that the input already contained the compressed version. But
> AI SDK resets the input to raw each step, so "skip" actually meant the LLM saw raw parts on the next step. The fix is
> to **actively replay** from cache at the start of every step rather than trusting prior prepareStep output. See
> `step-compactor.ts`'s `replayAll`.

### Cache-hit position invariant

The three mechanisms above combine into a verifiable **position invariant**:

> For any two consecutive steps N and N+1, if state (`appliedCrCount` / `toolCompactionState.applied` /
> `stageState.applied`) never regresses, then step N+1's LLM prompt is byte-identical to step N's in positions
> `[0, compactedPrefixEnd_N]`.

Concretized as a cache-hit matrix:

| State change between steps                        | `K_{N+1}` vs `K_N`  | Prefix bytes                                               | Anthropic cache result                                                                                    |
| ------------------------------------------------- | ------------------- | ---------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| None                                              | `K_{N+1} = K_N`     | `[0, K-1]` identical                                       | **Full hit** at `compactedPrefixEnd`                                                                      |
| New fallback consumed (Phase 5 Cr fires; count++) | `K_{N+1} = K_N + 1` | `[0, K_N - 1]` identical; `[K_N]` is the new round summary | **Partial hit** at step N's `K_N - 1`; step N+1's new breakpoint `K_{N+1} - 1` seeds future cache entries |
| New Ct / Cs / D1 compression (pending region)     | `K` unchanged       | `[0, K-1]` identical                                       | **Full hit**; pending byte changes don't affect prefix cache                                              |

The invariant hinges on: `applyRoundReplacements` being a pure function, `roundReplacements` being frozen, and
`cand.assistantSummary` being a shared reference — so same `(count, immutable-initial-prefix)` input yields
byte-identical output. Tool / stage replay only touches the pending region, never the prefix. `applyCacheControl` only
adds `cacheControl` markers to `providerOptions` (not content), so breakpoint placement doesn't disturb prefix
byte-identity either.

### Ordering constraint with reminder injection

The two typical things inside `prepareStep`: step compaction + reminder injection. **Order must be: compact →
`applyCacheControl` → reminder injection.**

```ts
const { messages: compacted, compactedPrefixEnd } = await stepCompactor.prepareStep(...);

// First: place breakpoints on the stable message set.
const prepared = applyCacheControl(compacted, model, { extraBreakpointAt: compactedPrefixEnd });

// Then: append transient reminders — outside all breakpoints, they don't
// participate in cache decisions.
if (ctx.reminders.length > 0) {
  prepared.push({ role: "user", content: "[system directive]\n..." });
}
```

Reversing the order (reminder first, `applyCacheControl` later) causes two failures simultaneously:

| Failure                  | Mechanism                                                                                                                                                                |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Rule 2 skipped           | The pushed pseudo-user makes `lastMessage.role === "user"` true, so the rule "cache the last real user message when last is not user" never fires                        |
| Rule 1 breakpoint wasted | The pseudo-user sits at the end of pending, a position that shifts every step. At the next step's `stepMessages`, that index holds a completely different message — miss |

### Anthropic 4-breakpoint budget

Anthropic prompt cache allows up to 4 `cache_control` breakpoints per request. This system exactly fills the budget:

| Breakpoint | Source                                   | Position                                                         |
| ---------- | ---------------------------------------- | ---------------------------------------------------------------- |
| 1          | `createCachedInstructions`               | system prompt                                                    |
| 2          | `applyCacheControl` Rule 1               | `messages[last]`                                                 |
| 3          | `applyCacheControl` Rule 2 (conditional) | last real user message (only when last is not user)              |
| 4          | `applyCacheControl` `extraBreakpointAt`  | `compactedPrefixEnd` (falls back to length/2 when no compaction) |

`applyCacheControl` internally uses a `marked: Set<number>` to deduplicate — if `compactedPrefixEnd` coincides with Rule
1/2's position, the budget is not wasted.

### Conservative corner

`compactedPrefixEnd` only tracks the **round-level** boundary (`summarizedRoundCount + appliedCrCount - 1`). Ct tool
compaction and Cs stage summarization also produce "cross-step stable" content in the pending region (via idempotent
replay), but they **do not advance the boundary** — `compactedPrefixEnd` still points to the last round summary.

This is a **safe conservative choice**:

- Correctness: the cache still hits the existing breakpoints; no miss is introduced.
- What is left on the table: the middle segment of stable tool/summary content doesn't get its own breakpoint.
- Why not fix it: tracking the stable position after tool compaction requires maintaining a
  `toolCompactionState.applied → position` map, a substantial complexity jump. Existing breakpoints already cover the
  bulk of the prefix; the remaining pending segment is typically under 20% of total tokens.

---

## Compaction Lifecycle

The sections above each cover a single facet — how `prepareInitialMessages` restores, the cache-vs-index separation, why
the three fields persist together. This section strings them into a single **complete lifecycle**: how tool / stage two
index sets + round-layer count flow between "DB → in-memory → DB", how each `prepareStep` **incrementally updates**
state, how the end of round does a **union write-back**, and how the next round re-initializes from DB.

![Compaction Lifecycle](/docs/images/agent-compaction-lifecycle.svg)

### Phase breakdown

**① Rn entry — read prior checkpoint**

`runAgentRound` reads `{ lastStepTotalTokens, compactedRounds, compactedToolIds, compactedStageIds }` from
`TaskMetadata`. `compactedRounds` is count-based ({ summarized, dropped }); the two id fields carry **cumulative**
semantics — they contain every compression decision from R1..R\_{n-1}. `runAgentRound` also seeds
`ZapvolContext.lastStepTotalTokens` from `checkpoint.lastStepTotalTokens` as the budget baseline; `onStepFinish`
overwrites it with `step.usage.totalTokens` each step.

**② `prepareInitialMessages` — eager three-layer restoration**

The checkpoint feeds into `prepareInitialMessages`, which completes restoration in a single pass: the round layer uses
`compactedRounds.{summarized, dropped}` to decide which rounds rebuild as summary/dropped; the tool and stage layers run
inside the per-round loop via `restoreRoundCompactions`, consulting `.compact.json` / `.stage.json` cache for ids in
`compactedToolIds` / `compactedStageIds`. The output `initialModelMessages` equals the state R\_{n-1}'s LLM saw at the
end of that round.

**③ `createStepCompactor` — fresh closure state**

A new compactor for each round initializes its closure state **from zero**:

```ts
{
  appliedCrCount: 0,
  toolCompactionState.applied: new Set(),
  stageState.applied: new Set(),
  roundReplacements: Object.freeze([...]),   // fallback pool from prepareInitialMessages
}
```

**Key**: the state tracks **only this round's new** compression decisions, not the full history. Prior decisions are
already materialized into the structure of `initialModelMessages` via ②, so state doesn't need to re-record them.

**④ prepareStep loop — idempotent replay + incremental additions**

Before every LLM call:

- **Phase 1 (always) Replay**: re-derive compressed state from raw stepMessages using current state:
  - `applyRoundReplacements(allMessages, roundReplacements, appliedCrCount)` — pure function
  - `applyToolRestoration(toolCompactionState.applied)` — splice compact via `.compact.json`
  - `applyStageRestorationAllRounds(stageState.applied)` — replace group with summary via `.stage.json`
- **Phase 2 Budget check**: if `lastUsage.totalTokens ≤ budget` → early return, state unchanged this step
- Only if over budget do the three **new-compression** paths run, each writing into state:

| Phase            | New compression type              | State change                                         | Side effect                                    |
| ---------------- | --------------------------------- | ---------------------------------------------------- | ---------------------------------------------- |
| 3 (Ct)           | New tool compaction               | `toolCompactionState.applied.add(newToolCallId)`     | Writes `.compact.json` (may call LLM)          |
| 4 (Cs)           | New stage summary / linear cutoff | `stageState.applied.add(newAnchorId)`                | Writes `.stage.json` (may call compaction LLM) |
| 5 (Cr)           | Consume more fallback             | `appliedCrCount++`                                   | No disk writes (fallbacks pre-built)           |
| 6 (D1 dropTools) | Force-drop tool placeholder       | `toolCompactionState.applied.add(droppedToolCallId)` | Writes `.compact.json` (no LLM call)           |

State is **monotonically growing across steps** — never removing anything. This is the prerequisite for the next step's
Phase 1 to reproduce the exact same compressed state idempotently from raw stepMessages.

**⑤ `captureCheckpoint` — union write-back**

After the stream drains, `createCheckpointCapture` constructs the new checkpoint by **unioning with prior** (not
overwriting):

```ts
compactedRounds.summarized = setupCompactedRounds.summarized + stepCompactor.roundCompactedCount;
compactedToolIds = [...new Set([...prevCheckpoint.compactedToolIds, ...toolCompactionState.applied])];
compactedStageIds = [...new Set([...prevCheckpoint.compactedStageIds, ...stageState.applied])];
```

Union is critical: writing only this round's state would overwrite and lose Rn-1's ids. `compactedRounds.summarized`
naturally accumulates via setup + runtime addition; the tool / stage layers achieve the same accumulation through Set
union.

**⑥ `finalizeRound` — atomic DB write**

The three `TaskMetadata` fields (lastStepTotalTokens + compactedRounds + two id lists) upsert in the **same**
`finalizeRound` call — all-or-nothing, so the next round reads a consistent snapshot. The `if (lastStepTotalTokens)`
guard in `task-service.ts` ensures: when no step completes (exception path), no metadata is written; DB retains the
prior checkpoint — safe across process restarts.

**⑦ Rn+1 entry — loops back to ①**

When Rn+1 starts, `runAgentRound` reads the very checkpoint Rn just wrote. Its `prepareInitialMessages` call now sees
Rn's new compression decisions already folded into the cumulative index sets, splicing the corresponding tools/stages
back from cache, and a fresh state closure starts the cycle again at ③.

### Core invariants

| Invariant                                             | Guarantee                                              | Code location                                |
| ----------------------------------------------------- | ------------------------------------------------------ | -------------------------------------------- |
| State monotonically grows within a round              | Precondition for idempotent replay                     | `Set.add` + `appliedCrCount++`               |
| `prior ∪ runtime` when writing checkpoint             | Cross-round accumulation never loses ids               | `agent-round.ts:createCheckpointCapture`     |
| Atomic three-field write                              | `lastStepTotalTokens` and indices stay consistent      | `task-service.ts:finalizeRound`              |
| `.compact.json` / `.stage.json` content is idempotent | Same id applied multiple times yields identical result | `applyToolRestoration` / `tryRestoreStageAt` |
| `applyRoundReplacements` is a pure function           | Same `(raw, count)` → same output                      | `step-compactor.ts:242`                      |

### Common misconceptions

- **"State should be reloaded from checkpoint at Rn+1 start"** — unnecessary and wrong. The checkpoint's job is to let
  `prepareInitialMessages` rebuild the messages into R\_{n-1}'s end state; state is the ledger of this round's **new**
  decisions. Historical decisions are already baked into `initialModelMessages`' structure. Reloading would conflate
  "new" with "historical."
- **"Overwriting the checkpoint is fine — Rn reprocesses all messages anyway"** — wrong. Rn processes only this round's
  **new** compressions; it doesn't re-emit ids for tools Rn-1 already compressed. Rn-1's ids aren't in Rn's state;
  overwriting would drop them.
- **"Snapshot the three fields every step"** — unnecessary. The checkpoint is written once at `finalizeRound` (stream
  end). Step-level state changes are pure in-memory operations, with `.compact.json` / `.stage.json` being written
  on-demand only when a new id is first compressed.

---

## Configuration

Key constants live in `config.ts` (algorithm thresholds) and `budget.ts` (`W_SYSTEM_DEFAULT` / `W_TOOLS_DEFAULT`, the
per-round wEff measurement defaults):

| Constant                       | Default | Purpose                                                                                                                          |
| ------------------------------ | ------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `BUDGET_RATIO`                 | 0.2     | Trigger threshold as fraction of `wEff` (migration starting value, spec §1.3 design target 0.85; see config.ts)                  |
| `HYSTERESIS_TARGET_RATIO`      | 0.85    | Stop threshold = `budget × this value`, leaves margin to prevent thrashing (spec §1.3)                                           |
| `W_OUTPUT`                     | 8000    | Reserved tokens for the model's output, deducted when computing `wEff`                                                           |
| `W_SYSTEM_DEFAULT`             | 10000   | Default system-prompt budget (override via `BudgetOpts.wSystem`; should be replaced by per-round measured value)                 |
| `W_TOOLS_DEFAULT`              | 5000    | Default tool-definitions budget (override via `BudgetOpts.wTools`)                                                               |
| `K_RECENT_ROUNDS_RAW`          | 1       | Latest K **finished** rounds excluded from Cr candidacy (2 raw rounds total including in-progress)                               |
| `TOOL_KEEP_BUDGET_RATIO`       | 0.3     | Ct volume protection: tools within `budget × this value` from newest exempt (replaces old `TOOL_KEEP_RECENT=N`)                  |
| `TOOL_HARD_CEILING_RATIO`      | 0.5     | Ct single-tool hard ceiling: any tool with size > `budget × this value` is a candidate regardless of recency                     |
| `TOOL_TRUNCATE_CHARS`          | 1000    | Character budget for Ct's `compact()` hook                                                                                       |
| `TOOL_MIN_TOKENS`              | 4500    | Lower size bound for Ct / dropTools candidates (small tools have no compaction ROI). `= 3 × TOOL_TARGET_TOKENS`                  |
| `TOOL_TARGET_TOKENS`           | 1500    | Per-tool target tokens after Ct compaction; also used by `countEffectiveSegmentTokens` to discount already-Ct tools              |
| `PRECOMPACT_TRIGGER_TOKENS`    | 2500    | `onToolCallFinish` precompact trigger: tool result ≥ this size synchronously runs cheap-LLM `compact()` and caches               |
| `SUMMARY_KEEP_BUDGET_RATIO`    | 0.4     | Cs linear cutoff volume protection: tail within `target × this value` exempt from summary (replaces old `SUMMARY_KEEP_RECENT=N`) |
| `SUMMARY_COOLDOWN_RATIO`       | 0.1     | Cs cooldown ratio: token growth must reach `target × this value` before re-summarizing                                           |
| `ROUND_TARGET_TOKENS`          | 3000    | Cr per-round summary target token count                                                                                          |
| `SEGMENT_TARGET_TOKENS`        | 3000    | Cs per-segment summary target token count                                                                                        |
| `SEGMENT_MIN_TOKENS`           | 5000    | Cs stage compactable gate (effective tokens < this value → keep stage inline, no ROI)                                            |
| `SEGMENT_LINEAR_CUTOFF_TOKENS` | 7500    | Cs A path linear cumulative segmentation threshold (`= SEGMENT_MIN_TOKENS × 1.5`)                                                |
| `TAIL_CEILING_RATIO`           | 0.5     | Tail user input hard ceiling: tail tokens > `budget × this value` triggers "oversize text part offload to file"                  |
| `ROUND_TOOL_OUTPUT_CHARS`      | 2000    | round-precompact: non-final tool-result truncation when feeding the compaction LLM                                               |
| `ROUND_TOOL_ARG_CHARS`         | 100     | round-precompact: tool-call input string-value truncation when feeding the compaction LLM                                        |

## Persisted Fields

Three paired compaction-related fields in `TaskMetadata` (DB `task.metadata` jsonb column):

| Field                 | Type                      | Purpose                                                                                                             |
| --------------------- | ------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `lastStepTotalTokens` | `number`                  | LLM-measured total tokens at end of previous round (`step.usage.totalTokens`)                                       |
| `compactedRounds`     | `{ summarized, dropped }` | Round layer (cumulative count): counts of Cr-folded / dropped compactable rounds; also carries Cr state recovery    |
| `compactedToolIds`    | `string[]`                | Tool layer index (cumulative union): all `toolCallId`s ever processed by Ct + dropTools placeholder up to end of Rn |
| `compactedStageIds`   | `string[]`                | Stage layer index (cumulative union): all `anchorToolCallId`s with Cs stage summary applied up to end of Rn         |

**Three-field paired write**: must be updated together in the same `finalizeRound` call — they collectively describe the
same compression snapshot. The two id fields are **cumulative**: `createCheckpointCapture` unions the prior checkpoint's
ids with this round's runtime state before writing. The next round's startup performs all three-layer restoration in a
single `prepareInitialMessages` pass:

```
prepareInitialMessages:
  computeRoundStatuses (by compactedRounds.{summarized, dropped} → round layer)
  buildResult per-round:
    raw → restoreRoundCompactions (by compactedToolIds / compactedStageIds → tool + stage layers)
```

The full restoration is **eager** — it doesn't depend on runtime budget pressure, guaranteeing the initial message state
≡ what Rn's LLM saw at the last step.

> **Removed field**: an earlier version persisted `compactedRoundIds: number[]` (the list of Cr-folded round indices) as
> a fourth field, but `prepareInitialMessages` never read it (recovery uses count-based logic) — removed. Full Cr
> self-contained serialization (with embedded summaryMessage) is left for v2 (spec §9.7.1 Plan B).
