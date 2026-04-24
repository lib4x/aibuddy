---
title: Context Compaction
description:
  Three-tier progressive compression — round degradation, per-tool semantic truncation, and stage-aware / LLM
  summarization with offloading
lang: en
order: 9
---

## Overview

As the agent executes multi-step tasks, the conversation history grows. A 20-step agent run with filesystem reads, grep
results, and code execution output can easily reach 100K+ tokens — exceeding many models' context windows. The
compaction system manages this through a **three-tier progressive compression strategy**, where each tier is more
expensive than the last and engages only if the previous one freed insufficient tokens.

All compaction logic resides in `@zapvol/backend/src/agent/compaction/`.

![Context Compaction](/docs/images/agent-compaction.svg)

---

## Three-Tier Architecture

| Tier       | Strategy                                                              | Cost                  | Token reduction  |
| ---------- | --------------------------------------------------------------------- | --------------------- | ---------------- |
| **Tier 0** | Swap raw rounds for pre-computed `RoundSummary`                       | O(1) — zero LLM cost  | ~90% per round   |
| **Tier 1** | Per-tool semantic truncation via `compact()` hooks                    | O(n) — per-tool hooks | Varies by tool   |
| **Tier 2** | Stage-aware stage summaries (primary) / LLM global summary (fallback) | O(n) + LLM call       | 80–95% per round |

The budget threshold is **80% of the model's context window** (`BUDGET_RATIO`). The remaining 20% provides headroom for
the system prompt, tool definitions, and the LLM's output generation.

---

## Orchestrator: Initial Message Preparation

The compaction orchestrator (`orchestrator.ts`) runs at agent startup via `restoreMessages()`. It takes the full message
history and produces a compressed initial message array.

![Initial Message Preparation](/docs/images/agent-compaction-orchestrator.svg)

### Algorithm

```
1. Split messages into rounds: [{U₁,A₁}, {U₂,A₂}, ...] + tail [Uₙ]
2. Estimate total tokens (precise lastContextTokens + new message estimate)
3. Initialize roundStatus from priorCompactedCount (align with previous round's edge)
4. If under budget → return initial state (preserve previous round's compression decisions)
5. If over budget → progressive compression:
   Phase 1: From oldest to newest, swap raw rounds for RoundSummary
   Phase 2: If still over → from oldest to newest, drop summary rounds entirely
6. Build ModelMessage[] + record roundFallbacks for runtime compaction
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

**Initialization**: starting from the oldest, mark the first `priorCompactedCount` compactable rounds as `summary` (see
[Cross-Round Compaction Consistency](#cross-round-compaction-consistency)). The rest start as `raw`.

**Phase 1**: if `estimatedTotal > budget`, swap remaining `raw` rounds for summary from oldest to newest until under
budget.

**Phase 2**: if Phase 1 is still insufficient, demote `summary` rounds to `dropped` from oldest to newest.

### Round Fallbacks

For rounds that remain `raw`, the orchestrator records **fallback entries** — each contains the position range in the
message array, a pre-built summary message, and the expected token reduction. The runtime step compactor can later swap
these in without an LLM call.

---

## Runtime Step Compaction

The `createStepCompactor()` function returns a closure that runs **before each LLM call** during agent execution. It
applies three levels of compression in order:

### Level 1: Sliding Round Degradation

Consumes `roundFallbacks` from oldest to newest — each swap replaces a raw round with its pre-computed summary. Zero LLM
cost since summaries were pre-computed.

### Level 2: Tool Output Truncation

Applies per-tool `compact()` hooks to older tool call results. See [Tier 1 detail](#tier-1--tool-output-truncation)
below.

### Level 3: LLM Summarization (Stage-aware)

When levels 1–2 are insufficient, LLM summarization triggers. The system first attempts the **stage-aware path**: if the
assistant message contains `write_todos` calls, it groups parts by stage boundaries and compresses each completed stage
individually. Falls back to global cutoff summarization when no `write_todos` is present. See
[Stage-aware Compaction](#stage-aware-compaction) below.

A **cooldown mechanism** prevents excessive summarization calls — after a Tier 2 invocation, the compactor tracks the
resulting token count and won't re-invoke until tokens grow significantly beyond that baseline.

---

## Tier 0 — Round Degradation

When a round is first summarized (via Tier 2), the system stores _both_ the original messages and the `RoundSummary`. On
subsequent budget pressure, it can swap the originals for the summary — an O(1) operation since the summary was
pre-computed.

This **dual-storage strategy** converts future compaction from an expensive LLM call into a cheap swap. The output
structure follows a predictable format:

```
[Round summary]
Results: Searched for TODO comments via grep (500 matches across 42 files)
Files changed: src/api/routes.ts — added rate limiting middleware
Facts: Rate limit threshold set to 100 req/min per user
Key decisions: Chose token bucket over sliding window for simplicity
```

---

## Tier 1 — Tool Output Truncation

The `truncateTools()` function in `tool-truncation.ts` implements gradient truncation: it preserves the most recent N
tool results intact and compresses older ones from oldest to newest.

![Tool Output Truncation](/docs/images/agent-compaction-tool-truncation.svg)

### Algorithm

```
1. Collect all unprocessed tool parts (oldest → newest)
2. Protect the last N parts (TOOL_KEEP_RECENT) — these inform the LLM's next step
3. From oldest candidate: call tool's compact() hook
4. After each compaction, check if under budget — stop if so
5. Record processed toolCallIds to avoid re-compaction in future steps
```

### Key Invariant

The **last tool output is always preserved intact**. The LLM's most recent tool result is the most likely to inform its
next reasoning step — compressing it would degrade output quality.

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

`extractStageGroups()` (`stage-grouping.ts`) runs a state machine over each assistant UIMessage's parts:

- Each `write_todos` call where `displayTodo` (determined by `getDisplayTodo()`) changes marks a stage boundary
- Consecutive `write_todos` calls with the same `displayTodo` belong to the same group
- Groups with subsequent groups are marked `completed`; the final group is the active group

### Compression Flow

```
0. Offload originalModel once (one snapshot shared across multi-round stage compaction)
1. From oldest, iterate all assistants in truncated:
   a. extractStageGroups → groups
   b. No completed groups → skip this assistant, try next
   c. For each completed group:
      - Read persistent cache (key = last write_todos toolCallId in group)
      - Cache miss → add to batch
   d. Single LLM call to summarize this assistant's uncached completed groups
   e. Write cache (fire-and-forget)
   f. Rebuild messages: [prefix messages, stageSummaryMsg, rebuiltAssistant, suffix messages]
   g. Re-estimate tokens; stop if ≤ budget
2. All assistants tried but still over budget → fall back to linear cutoff
   (filterExistingSummaries skips the stage summaries we just inserted)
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
`compacted_outputs/{taskId}/tc_07.stage.json`. Then `formatStageSummaries` serializes it into a markdown block wrapped
in a `<system-reminder>` tag (rationale below in [Design decision](#design-decision-why-system-reminder--user-text)):

```
<system-reminder>
Framework-injected summary of earlier completed work stages (compacted to save context — not a user request):

### Stage 1: Create login API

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

**⑤ Rebuilt message array**

The original `assistant.parts` is split into "prefix / completed groups / suffix / active group". **All 3 tool calls + text parts of the completed group are removed from the assistant**; they're replaced by the summary text above (inserted as a separate `user` message before the assistant):

```
UIMessage[n]:   user          original user request (unchanged)
UIMessage[n+1]: user          ← newly inserted <system-reminder> summary (④)
UIMessage[n+2]: assistant     ← rebuilt: parts = prefixParts + suffixParts + activeParts
                 parts: [
                   ...prefixParts,      // opening text before the first write_todos
                   ...suffixParts,      // orphan parts after an allDone group, if any
                   ...activeParts,      // full parts of the unfinished stage
                 ]
```

**Key**: the 3 tool-call and tool-result parts are gone — the model can no longer see their structured data in
subsequent steps; only the prose summary remains. To retrieve the original content, the model can `read_file` the
markdown snapshot `offloadToSandbox` wrote at the start of this step.

### Multiple stages at once

If an assistant has multiple completed stages (the `displayTodo` changed more than once),
`batchSummarizeStages` compresses all uncached completed stages in **a single LLM call** (schema output
`stages: StageSummary[]`). All `### Stage N: ...` blocks are concatenated into **one** `<system-reminder>` message —
not split across multiple messages. The active stage is always preserved intact.

### Protection boundary — what is not compressed

- **Active stage (unfinished group) parts** — current in-progress work, preserved fully
- **Prefix parts before the first write_todos** — opening thoughts, model self-planning, preserved
- **Latest todos state** — contained in the active group's `write_todos` call, naturally preserved
- **Original user message** — lives outside `assistant.parts`; stage compaction never touches it

### Design decision: why `<system-reminder>` + user text

Stage compaction replaces N structured tool calls with one prose summary. This substitution involves two subtle
choices that could affect model behaviour:

**Choice 1: role=user + `<system-reminder>` tag (current)**, vs. alternatives — role=assistant text part / fake
tool_result / plain user text (no tag):

- **role=assistant text** — the model may interpret the summary as "something I wrote myself" and continue the prose
  style in first person; it also may detect a style mismatch with the compaction LLM's voice
- **fake tool_result** (e.g., wrap the summary as a `stage_retrospect` tool output) — architecturally clean but
  requires registering a never-truly-implemented fake tool, polluting the tool schema for marginal gain
- **plain user text (no tag)** — may be misread as "the user is asking me to summarize", triggering an answer rather
  than continuation
- **`<system-reminder>` (current)** — Claude-family models saw this tag heavily during training (via Claude Code's
  system-reminder injection pattern) and reliably recognize it as framework-injected context, not a user request.
  Non-Anthropic models don't have this tag-specific recognition but the tag is harmless; the inline preamble
  `Framework-injected summary ... not a user request` provides a fallback semantic signal for generic models.

**Choice 2: delete all `write_todos` calls from completed stages (current)**, vs. keeping each completed stage's
anchor `write_todos` as a structural breadcrumb alongside the summary (mirroring the frontend's "group by
write_todos" rendering).

We considered the latter and rejected it for these reasons:

- **Low information uniqueness**: historical `write_todos` snapshots would only add "plan-evolution timeline" and
  "ReAct call breadcrumbs". Current todos state is fully carried by the active stage's write_todos; what was actually
  done is carried by the prose summary; scenarios requiring historical plan-timeline reasoning are extremely rare
- **High redundancy**: three overlapping "stage 1 is done" signals (summary's Results + active write_todos' done
  status + historical write_todos' done status)
- **Non-trivial token cost**: each `write_todos` serializes its full todos array — roughly 300 tokens each. 10 stages
  would add ~3K tokens, **cutting compression ratio from ~30× to ~10×**
- **Out-of-distribution prompt shape**: consecutive `write_todos` calls with no intervening text or tool calls don't
  match the ReAct pattern the model saw during training (normal flow: write_todos → text → tool → result →
  write_todos), potentially inducing the model itself to emit empty back-to-back write_todos updates
- **Frontend/backend asymmetry**: the frontend uses write_todos as a **render boundary** (near-zero cost because UI
  can fold content); the model reads a **linear token stream** (each anchor costs real tokens every step). The
  consumption model isn't symmetric, so structural conventions don't port directly

**Cross-side debug needs** (comparing what the frontend shows vs what the model sees) are addressed by the
`.stage.json` cache plus `offloadToSandbox`'s markdown snapshots — observability tooling, not prompt structure.

### Unified framework-injected summary detection

Three kinds of framework-injected summary messages share one format convention:

| Source | Triggered in | Wrapping format |
| --- | --- | --- |
| Stage compaction | mechanism 2 stage-aware path | `<system-reminder>` + "Framework-injected summary of earlier completed work stages" |
| Cross-round round summary | `restoreMessages` planCompacted + runtime `applyFallbacks` degradation | `<system-reminder>` + "Framework-injected summary of an earlier completed conversation round" |
| Linear cutoff global summary | mechanism 2 fallback path | `<system-reminder>` + "Framework-injected summary of earlier completed conversation rounds" |

All three preambles contain the phrase `compacted to save context`. `filterExistingSummaries` uses this phrase to
recognize "this message is already a summary" and skip it when choosing messages to re-summarize, preventing
"summary-of-a-summary" loss of fidelity.

---

## Tier 2 — LLM Summarization (Traditional Cutoff Fallback)

When the stage-aware path is not applicable (no `write_todos`) or the LLM fails, the system falls back to traditional
global summarization. It invokes a smaller, faster model to produce a structured `RoundSummary`:

```typescript
interface RoundSummary {
  results: string[]; // What the agent accomplished
  fileChanges: FileChange[]; // Files modified, with per-file descriptions
  facts: string[]; // Key facts discovered
  keyDecisions: string[]; // Decisions made and their rationale
}
```

### Offload Path

The full round data is persisted to external storage (Cloudflare R2 on the server, local filesystem on desktop) before
summarization. The offload path is included in the summary (e.g., `tasks/abc123/round-3.json`), enabling the agent to
retrieve details via `read_file` if needed later.

### Summarization Model

Tier 2 uses a dedicated compaction model (typically a smaller, faster model than the main agent model) to minimize cost
and latency. The model ID is configured in `CompactionDeps.compactionModelId`.

### Cooldown Strategy

After a Tier 2 invocation, the compactor records the resulting token count (`lastSummaryTokens`). It won't invoke Tier 2
again until the current token count exceeds this baseline by a significant margin — preventing a feedback loop where
every step triggers expensive summarization.

---

## Cross-Round Compaction Consistency

Compaction state must remain consistent across agent execution rounds, otherwise token estimates drift. The system
solves this via **four-field paired persistence + eager restoration**.

![Cross-Round Compaction Consistency](/docs/images/agent-compaction-cross-round.svg)

### Problem

`lastContextTokens` is a precise LLM measurement (`step.usage.totalTokens`) reflecting the token count of messages **in
their compressed state** when sent to the LLM. The next round's `restoreMessages` uses
`estimatedTotal = lastContextTokens + tail_tokens` to decide whether compaction is needed. If the two rounds disagree on
compression state:

- End of Rn: R₁, R₂ are summary; R₃, R₄ are raw (tools truncated by Tier 1) → `lastContextTokens` reflects that state
- Rn+1 rebuilds from DB and evaluates as all raw → `estimatedTotal` underestimates by `(raw - summary)` per previously
  compressed round
- Consequence: `estimatedTotal ≤ budget` passes the check but actual tokens exceed budget → context overflow

### Cache vs Index (Key Concept)

The key to cross-round consistency is separating **compression content** from **compression decisions**:

| Concept                          | Storage                               | Semantic                                            | Application                                   |
| -------------------------------- | ------------------------------------- | --------------------------------------------------- | --------------------------------------------- |
| **Cache** (compressed content)   | `.compact.json` / `.stage.json` files | "If you were to compress this, result looks like X" | Can be precomputed, reusable across any round |
| **Index** (compression decision) | `TaskMetadata.compactedXxxIds`        | "Rn **actually** applied these compressions"        | Snapshot manifest paired with `contextTokens` |

**Example**: a tool within the `TOOL_KEEP_RECENT` protection range wasn't truncated by Rn, but its `.compact.json` cache
may exist from an earlier round. Restoring by cache alone would wrongly compress it; restoring by index matches Rn's
actual decision exactly.

### Four-Field Paired Snapshot

Rn persists **four fields** that together describe the same compression snapshot:

| Field               | Type                             | Layer | Meaning                                                                                    |
| ------------------- | -------------------------------- | ----- | ------------------------------------------------------------------------------------------ |
| `contextTokens`     | `number`                         | —     | LLM-measured token count at end of Rn (anchor)                                             |
| `compactedRounds`   | `{ summarized, dropped }`        | round | Counts of rounds summarized / dropped (**cumulative** — grows across rounds)               |
| `compactedToolIds`  | `string[]`                       | tool  | All `toolCallId`s ever truncated by Tier 1 up to end of Rn (**cumulative** — union)        |
| `compactedStageIds` | `string[]`                       | stage | All `anchorToolCallId`s with stage summary applied up to end of Rn (**cumulative** — union)|

All four **must be written together atomically** (within `finalizeRound`) — any lag leaves Rn+1's restoration
inconsistent with `contextTokens`.

**Cumulative semantics**: the three index fields describe "everything compressed up to end of Rn", not "what's
new in Rn". Every round, `buildCheckpointCapture` unions the prior checkpoint's ids with this round's runtime
state (Set-deduped) before writing. If we wrote only this round's new ids, Rn-1's ids would be overwritten;
Rn+1's `restoreRoundCompactions` would find no decision record for those ids, and the corresponding tools /
stages would surface uncompressed to the LLM — even though the `.compact.json` / `.stage.json` cache still
holds the content. Index is authoritative; cache is content.

### Cross-Round Sequence

**Round N execution: collect three-layer indices**

1. `restoreMessages` makes round-layer decision → `planCompactedRounds: { summarized, dropped }`
2. `step compactor` runs each step:
   - Phase 1 (replay): `applyFallbacks` replays `appliedFallbackCount` entries idempotently; tool / stage replayed from cache
   - Phase 3 (consume): if over budget, increment `appliedFallbackCount` to consume more fallbacks
   - Phase 4 (new tool): `truncateTools` applies new compressions → writes `truncationState.tools`
   - Phase 5 (new stage): stage-aware compaction applies → writes `stageState.applied`
3. Last step's LLM measures `usage.totalTokens = X`

**`finalizeRound` persistence** (note the union semantics for tool / stage)

```typescript
contextTokens = X;
compactedRounds = {
  summarized: planCompactedRounds.summarized + stepCompactor.roundCompactedCount, // count accumulates
  dropped: planCompactedRounds.dropped,
};
// tool / stage: prior checkpoint ∪ this round's runtime state, deduped via Set
compactedToolIds = [...new Set([...priorCheckpoint.compactedToolIds, ...truncationState.tools])];
compactedStageIds = [...new Set([...priorCheckpoint.compactedStageIds, ...stageState.applied])];
```

**Round N+1 start: eager restoration**

`restoreMessages` performs all three-layer restoration in a single pass (**not a post-process step**, to avoid fallback
position drift):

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

Step 3: Output initialModelMessages (state ≡ Rn's final) + roundFallbacks (positions correct)
```

**Budget check**: `estimatedTotal = lastContextTokens + tail_tokens` (semantically exact after restoration)

- `≤ budget` → return as-is, ship to LLM
- `> budget` → step compactor phase 1/2 apply **incremental** compression (only add, never undo)

### Per-Round Integration (Design Decision)

All three-layer restoration is **integrated into `restoreMessages`'s per-round iteration**, not a separate post-process
step. Reasons:

- **roundFallback position correctness**: fallback `start/length` are built during round conversion, naturally
  reflecting the restored layout (including any inserted stage summary). Later `applyFallbacks` replay (ORIGINAL
  positions + cumulative delta) preserves message structure.
- **Atomicity**: a single round's three-layer restoration completes within the same scope, avoiding cross-round partial
  state.
- **Stage restoration atomicity**: within a round, stage restoration either **all cache hits and applies**, or **fully
  aborts preserving raw** (partial miss would cause the rebuilt assistant to lose group parts).

### Identity Layering

Cross-round persistence never relies on AI SDK message IDs (`toUIMessages` regenerates IDs each call — unstable). Each
layer has its own stable identity:

| Layer    | Stable identity    | Persistence                                             | Purpose                             |
| -------- | ------------------ | ------------------------------------------------------- | ----------------------------------- |
| Round    | Summary / dropped counts | `TaskMetadata.compactedRounds`                    | Aligns round compression edge       |
| Tool     | `toolCallId`       | `TaskMetadata.compactedToolIds` + `.compact.json` cache | Eager restore tool truncation       |
| Stage    | `anchorToolCallId` | `TaskMetadata.compactedStageIds` + `.stage.json` cache  | Eager restore stage summaries       |
| Per-step | Array index        | In-memory only (`RoundFallback.start`)                  | Ephemeral, doesn't cross agent runs |

Every layer follows the **"Cache (content) + Index (decision)" separation** pattern.

### Precision Boundaries

**tokenReduction overestimation**: if stage restoration shrinks a round's content, the corresponding roundFallback's
`tokenReduction` is still computed from pre-restoration `originalTokens` — actual savings < recorded value. This causes
`consumeMoreFallbacks` to **slightly over-compress** (safe direction), with mechanism 1/2 as backstop.

---

## Compaction Boundary as Anthropic Prompt Cache Anchor

Compaction is not only about "fewer messages." `step-compactor` emits, alongside the compacted messages, a **cross-step byte-identical prefix boundary** — the most valuable breakpoint position for Anthropic prompt cache.

### The problem: length/2 heuristic drifts

`applyCacheControl` (`model.ts`) historically placed its third breakpoint at `Math.floor(length / 2)` for long conversations. That is a **position heuristic** — step N's midpoint and step N+1's midpoint land on different messages with different content; the prefix cannot be byte-identical and the cache almost always misses.

### The contract: CompactResult.compactedPrefixEnd

`compact()` returns `{ messages, compactedPrefixEnd }`, where `compactedPrefixEnd = initialMessageCount + appliedFallbackCount - 1` — the index of the last summary message. `applyCacheControl` accepts an `extraBreakpointAt` option and uses it instead of the length/2 heuristic:

```
messages layout (K = initialMessageCount + appliedFallbackCount):

  stable compacted prefix                active pending
  [ S₁, S₂, ..., Sₖ  ] [ u_new, a_new, tool_res, ... ]
                 ↑
          compactedPrefixEnd
          applyCacheControl places the breakpoint here
```

`initialMessageCount` is the count of round summaries `restoreMessages` places in
`initialModelMessages` at round entry (immutable within the round). `appliedFallbackCount`
is the number of fallbacks the step-compactor has consumed at runtime (monotonically increasing).

### How the prefix actually stays byte-identical across steps

This is a **common pitfall**: AI SDK 6 does **not** write `prepareStep`'s returned `messages`
back into its internal accumulator. Each step rebuilds
`stepInputMessages = [...initialMessages, ...responseMessages]` from scratch (AI SDK 6
`dist/index.mjs:4219` / `:7109`), and `responseMessages.push(...)` only pushes the model's
**actual** output (`:4503` / `:7546`) — not `prepareStep`'s return value.

So "byte-identical prefix" **cannot** rely on "last step's prepareStep output becomes this
step's input." What actually makes it hold are three independent mechanisms:

1. **`initialMessages` is immutable.** After `agent.stream({ messages: initialModelMessages })`,
   AI SDK never mutates the initial array for the lifetime of the stream. The head summary
   prefix (`initialMessageCount` entries) lives here and is naturally stable across steps.
2. **`responseMessages` is append-only.** AI SDK only pushes real model output (assistant +
   tool results) and never modifies prior entries. Messages already appended stay byte-equal
   in subsequent steps.
3. **Step-compactor replays idempotently.** At the top of every `compact()`, the compactor
   re-derives the compressed state from raw `stepMessages` using its closure state
   (`appliedFallbackCount`, `truncationState.tools`, `stageState.applied`):
   - `applyFallbacks(messages, roundFallbacks, count)` is a pure function (ORIGINAL positions
     + cumulative delta). Same `(count, raw)` → identical output.
   - Tool layer: `applyToolRestoration` reads `.compact.json` cache for each id in
     `state.tools` and splices the compacted part back in.
   - Stage layer: `applyStageRestorationAllRounds` reads `.stage.json` cache for each id in
     `state.applied` and replaces completed group parts with a summary message.

All three layers follow **Cache + Index** separation (cache stores content; Set records "this
round applied"). Because state grows monotonically (Sets only `add`; `appliedFallbackCount`
never decreases), replay from the same raw input produces the same `messages[0..compactedPrefixEnd]`
bytes every step.

> **Why we don't trust prepareStep's output to persist** — the compactor previously relied on
> `state.tools.has(id)` to **skip** already-compressed tools, under the assumption that the
> input already contained the compressed version. But AI SDK resets the input to raw each step,
> so "skip" actually meant the LLM saw raw parts on the next step. The fix is to **actively replay**
> from cache at the start of every step rather than trusting prior prepareStep output. See
> `step-compactor.ts`'s `replayAll`.

### Cache-hit position invariant

The three mechanisms above combine into a verifiable **position invariant**:

> For any two consecutive steps N and N+1, if state (`appliedFallbackCount` /
> `truncationState.tools` / `stageState.applied`) never regresses, then step N+1's LLM prompt
> is byte-identical to step N's in positions `[0, compactedPrefixEnd_N]`.

Concretized as a cache-hit matrix:

| State change between steps                 | `K_{N+1}` vs `K_N`     | Prefix bytes                                               | Anthropic cache result                                                                                    |
| ------------------------------------------ | ---------------------- | ---------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| None                                       | `K_{N+1} = K_N`        | `[0, K-1]` identical                                       | **Full hit** at `compactedPrefixEnd`                                                                      |
| New fallback consumed (count+1)            | `K_{N+1} = K_N + 1`    | `[0, K_N - 1]` identical; `[K_N]` is the new summary       | **Partial hit** at step N's `K_N - 1`; step N+1's new breakpoint `K_{N+1} - 1` seeds future cache entries |
| New tool / stage compression (pending region) | `K` unchanged          | `[0, K-1]` identical                                       | **Full hit**; pending byte changes don't affect prefix cache                                              |

The invariant hinges on: `applyFallbacks` being a pure function, `roundFallbacks` being frozen,
and `fb.summaryMessage` being a shared reference — so same `(count, immutable-initial-prefix)`
input yields byte-identical output. Tool / stage replay only touches the pending region, never
the prefix. `applyCacheControl` only adds `cacheControl` markers to `providerOptions` (not
content), so breakpoint placement doesn't disturb prefix byte-identity either.

### Ordering constraint with reminder injection

The two typical things inside `prepareStep`: step compaction + reminder injection. **Order must be: compact → `applyCacheControl` → reminder injection.**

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

| Failure                    | Mechanism                                                                                                                                                                |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Rule 2 skipped             | The pushed pseudo-user makes `lastMessage.role === "user"` true, so the rule "cache the last real user message when last is not user" never fires                        |
| Rule 1 breakpoint wasted   | The pseudo-user sits at the end of pending, a position that shifts every step. At the next step's `stepMessages`, that index holds a completely different message — miss |

### Anthropic 4-breakpoint budget

Anthropic prompt cache allows up to 4 `cache_control` breakpoints per request. This system exactly fills the budget:

| Breakpoint | Source                                       | Position                                                                       |
| ---------- | -------------------------------------------- | ------------------------------------------------------------------------------ |
| 1          | `createCachedInstructions`                   | system prompt                                                                  |
| 2          | `applyCacheControl` Rule 1                   | `messages[last]`                                                               |
| 3          | `applyCacheControl` Rule 2 (conditional)     | last real user message (only when last is not user)                            |
| 4          | `applyCacheControl` `extraBreakpointAt`      | `compactedPrefixEnd` (falls back to length/2 when no compaction)               |

`applyCacheControl` internally uses a `marked: Set<number>` to deduplicate — if `compactedPrefixEnd` coincides with Rule 1/2's position, the budget is not wasted.

### Conservative corner

`compactedPrefixEnd` only tracks the **round-level** boundary (`initialMessageCount + appliedFallbackCount`). Tier 1 tool truncation and Tier 2 LLM summarization also produce "cross-step stable" content in the pending region (via idempotent replay), but they **do not advance the boundary** — `compactedPrefixEnd` still points to the last round summary.

This is a **safe conservative choice**:

- Correctness: the cache still hits the existing breakpoints; no miss is introduced.
- What is left on the table: the middle segment of stable tool/summary content doesn't get its own breakpoint.
- Why not fix it: tracking the stable position after tool truncation requires maintaining a `truncationState.tools → position` map, a substantial complexity jump. Existing breakpoints already cover the bulk of the prefix; the remaining pending segment is typically under 20% of total tokens.

---

## Compaction Lifecycle

The sections above each cover a single facet — how `restoreMessages` restores, the cache-vs-index separation, why the
four fields persist together. This section strings them into a single **complete lifecycle**: how the three index sets
flow between "DB → in-memory → DB", how each `prepareStep` **incrementally updates** state, how the end of round does a
**union write-back**, and how the next round re-initializes from DB.

![Compaction Lifecycle](/docs/images/agent-compaction-lifecycle.svg)

### Phase breakdown

**① Rn entry — read prior checkpoint**

`runAgentRound` reads `{ contextTokens, compactedRounds, compactedToolIds, compactedStageIds }` from `TaskMetadata`.
The three index fields carry **cumulative** semantics — they contain every compression decision from R1..R_{n-1}.

**② `restoreMessages` — eager three-layer restoration**

The checkpoint feeds into `restoreMessages`, which completes restoration in a single pass: the round layer uses
`compactedRounds.{summarized, dropped}` to decide which rounds rebuild as summary/dropped; the tool and stage layers
run inside the per-round loop via `restoreRoundCompactions`, consulting `.compact.json` / `.stage.json` cache for ids
in `compactedToolIds` / `compactedStageIds`. The output `initialModelMessages` equals the state R_{n-1}'s LLM saw at
the end of that round.

**③ `createStepCompactor` — fresh closure state**

A new compactor for each round initializes its closure state **from zero**:

```ts
{
  appliedFallbackCount: 0,
  truncationState.tools: new Set(),
  stageState.applied: new Set(),
  roundFallbacks: Object.freeze([...]),   // fallback pool from restoreMessages
}
```

**Key**: the state tracks **only this round's new** compression decisions, not the full history. Prior decisions are
already materialized into the structure of `initialModelMessages` via ②, so state doesn't need to re-record them.

**④ prepareStep loop — idempotent replay + incremental additions**

Before every LLM call:

- **Phase 1 (always) Replay**: re-derive compressed state from raw stepMessages using current state:
  - `applyFallbacks(allMessages, roundFallbacks, appliedFallbackCount)` — pure function
  - `applyToolRestoration(state.tools)` — splice compact via `.compact.json`
  - `applyStageRestorationAllRounds(state.applied)` — replace group with summary via `.stage.json`
- **Phase 2 Budget check**: if `lastUsage.totalTokens ≤ budget` → early return, state unchanged this step
- Only if over budget do the three **new-compression** paths run, each writing into state:

| Phase | New compression type | State change | Side effect |
| --- | --- | --- | --- |
| 3 | Consume more fallback | `appliedFallbackCount++` | No disk writes (fallbacks pre-built) |
| 4 | New tool truncation | `state.tools.add(newToolCallId)` | Writes `.compact.json` |
| 5 | New stage summary | `state.applied.add(newAnchorId)` | Writes `.stage.json` (may call compaction LLM) |

State is **monotonically growing across steps** — never removing anything. This is the prerequisite for the next
step's Phase 1 to reproduce the exact same compressed state idempotently from raw stepMessages.

**⑤ `captureCompactionCheckpoint` — union write-back**

After the stream drains, `buildCheckpointCapture` constructs the new checkpoint by **unioning with prior** (not
overwriting):

```ts
compactedRounds.summarized = planCompactedRounds.summarized + stepCompactor.roundCompactedCount;
compactedToolIds  = [...new Set([...priorCheckpoint.compactedToolIds,  ...state.tools])];
compactedStageIds = [...new Set([...priorCheckpoint.compactedStageIds, ...state.applied])];
```

Union is critical: writing only this round's state would overwrite and lose Rn-1's ids. `compactedRounds.summarized`
naturally accumulates via plan + runtime addition; the tool / stage layers achieve the same accumulation through Set
union.

**⑥ `finalizeRound` — atomic DB write**

The four `TaskMetadata` fields (contextTokens + three indices) upsert in the **same** `finalizeRound` call — all-or-
nothing, so the next round reads a consistent snapshot.

**⑦ Rn+1 entry — loops back to ①**

When Rn+1 starts, `runAgentRound` reads the very checkpoint Rn just wrote. Its `restoreMessages` call now sees Rn's
new compression decisions already folded into the cumulative index sets, splicing the corresponding tools/stages back
from cache, and a fresh state closure starts the cycle again at ③.

### Core invariants

| Invariant | Guarantee | Code location |
| --- | --- | --- |
| State monotonically grows within a round | Precondition for idempotent replay | `Set.add` + `appliedFallbackCount++` |
| `prior ∪ runtime` when writing checkpoint | Cross-round accumulation never loses ids | `agent-round.ts:buildCheckpointCapture` |
| Atomic four-field write | `contextTokens` and indices stay consistent | `task-service.ts:finalizeRound` |
| `.compact.json` / `.stage.json` content is idempotent | Same id applied multiple times yields identical result | `applyCachedToolResult` / `tryRestoreStageAt` |
| `applyFallbacks` is a pure function | Same `(raw, count)` → same output | `step-compactor.ts:242` |

### Common misconceptions

- **"State should be reloaded from checkpoint at Rn+1 start"** — unnecessary and wrong. The checkpoint's job is to let
  `restoreMessages` rebuild the messages into R_{n-1}'s end state; state is the ledger of this round's **new** decisions.
  Historical decisions are already baked into `initialModelMessages`' structure. Reloading would conflate "new" with
  "historical."
- **"Overwriting the checkpoint is fine — Rn reprocesses all messages anyway"** — wrong. Rn processes only this round's
  **new** compressions; it doesn't re-emit ids for tools Rn-1 already compressed. Rn-1's ids aren't in Rn's state;
  overwriting would drop them.
- **"Snapshot the four fields every step"** — unnecessary. The checkpoint is written once at `finalizeRound` (stream
  end). Step-level state changes are pure in-memory operations, with `.compact.json` / `.stage.json` being written
  on-demand only when a new id is first compressed.

---

## Configuration

Key constants in `config.ts`:

| Constant                 | Default | Purpose                                                                            |
| ------------------------ | ------- | ---------------------------------------------------------------------------------- |
| `BUDGET_RATIO`           | 0.8     | Token budget as fraction of context window                                         |
| `TOOL_KEEP_RECENT`       | 6       | Number of recent tool results to preserve intact                                   |
| `TOOL_TRUNCATE_CHARS`    | 1000    | Character budget hint passed to tool `compact()` hooks during step truncation      |
| `SUMMARY_KEEP_RECENT`    | 10      | Number of recent tool parts to preserve during LLM summarization                   |
| `SUMMARY_COOLDOWN_RATIO` | 0.1     | Cooldown ratio (token growth must reach budget × this value before re-summarizing) |

## Persisted Fields

Four paired compaction-related fields in `TaskMetadata` (DB `task.metadata` jsonb column):

| Field               | Type                             | Purpose                                                                                                           |
| ------------------- | -------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `contextTokens`     | `number`                         | LLM-measured total tokens at end of previous round (`step.usage.totalTokens`)                                     |
| `compactedRounds`   | `{ summarized, dropped }`        | Round layer index (cumulative): counts of summarized / dropped compactable rounds                                 |
| `compactedToolIds`  | `string[]`                       | Tool layer index (cumulative union): all `toolCallId`s ever truncated by Tier 1 up to end of Rn                   |
| `compactedStageIds` | `string[]`                       | Stage layer index (cumulative union): all `anchorToolCallId`s with stage summary applied up to end of Rn          |

**Four-field paired write**: must be updated together in the same `finalizeRound` call — they collectively describe the
same compression snapshot. The three index fields are **cumulative**: `buildCheckpointCapture` unions the prior
checkpoint's ids with this round's runtime state before writing. The next round's startup performs all three-layer
restoration in a single `restoreMessages` pass:

```
restoreMessages:
  resolveRoundStatus (by compactedRounds.{summarized, dropped} → round layer)
  buildResult per-round:
    raw → restoreRoundCompactions (by compactedToolIds / compactedStageIds → tool + stage layers)
```

The full restoration is **eager** — it doesn't depend on runtime budget pressure, guaranteeing the initial message state
≡ what Rn's LLM saw at the last step.
