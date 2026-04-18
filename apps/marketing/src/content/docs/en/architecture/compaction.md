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

| Field                 | Type       | Layer | Meaning                                                  |
| --------------------- | ---------- | ----- | -------------------------------------------------------- |
| `contextTokens`       | `number`   | —     | LLM-measured token count at end of Rn (anchor)           |
| `compactedRoundCount` | `number`   | round | Count of compressed (summary/dropped) compactable rounds |
| `compactedToolIds`    | `string[]` | tool  | `toolCallId`s actually truncated by Tier 1               |
| `compactedStageIds`   | `string[]` | stage | `anchorToolCallId`s with stage summary applied by Tier 2 |

All four **must be written together atomically** (within `finalizeRound`) — any lag leaves Rn+1's restoration
inconsistent with `contextTokens`.

### Cross-Round Sequence

**Round N execution: collect three-layer indices**

1. `restoreMessages` makes round-layer decision → `planCompactedCount`
2. `step compactor` runs each step:
   - `compactRounds` consumes fallback → increments `runtimeCompactedCount` (+ advances `initialCount` to prevent later
     re-processing)
   - `truncateTools` apply → writes `truncationState.tools`
   - `stage-aware compaction` apply → writes `stageState.applied`
3. Last step's LLM measures `usage.totalTokens = X`

**`finalizeRound` persistence**

```typescript
contextTokens = X;
compactedRoundCount = planCompactedCount + runtimeCompactedCount;
compactedToolIds = [...truncationState.tools];
compactedStageIds = [...stageState.applied];
```

**Round N+1 start: eager restoration**

`restoreMessages` performs all three-layer restoration in a single pass (**not a post-process step**, to avoid fallback
position drift):

```
Step 1: Init roundStatus from compactedRoundCount (round layer)
        → mark first K compactable rounds as summary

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
  reflecting the restored layout (including any inserted stage summary). Later `compactRounds` splice won't corrupt
  message structure.
- **Atomicity**: a single round's three-layer restoration completes within the same scope, avoiding cross-round partial
  state.
- **Stage restoration atomicity**: within a round, stage restoration either **all cache hits and applies**, or **fully
  aborts preserving raw** (partial miss would cause the rebuilt assistant to lose group parts).

### Identity Layering

Cross-round persistence never relies on AI SDK message IDs (`toUIMessages` regenerates IDs each call — unstable). Each
layer has its own stable identity:

| Layer    | Stable identity    | Persistence                                             | Purpose                             |
| -------- | ------------------ | ------------------------------------------------------- | ----------------------------------- |
| Round    | Compactable count  | `TaskMetadata.compactedRoundCount`                      | Aligns round compression edge       |
| Tool     | `toolCallId`       | `TaskMetadata.compactedToolIds` + `.compact.json` cache | Eager restore tool truncation       |
| Stage    | `anchorToolCallId` | `TaskMetadata.compactedStageIds` + `.stage.json` cache  | Eager restore stage summaries       |
| Per-step | Array index        | In-memory only (`RoundFallback.start`)                  | Ephemeral, doesn't cross agent runs |

Every layer follows the **"Cache (content) + Index (decision)" separation** pattern.

### Precision Boundaries

**Dropped vs summary not distinguished**: `compactedRoundCount` doesn't differentiate these states. If Rn ended with
dropped rounds (under tight budget), Rn+1 marks them as summary (overcounting by `sum_dropped` tokens) — a **bounded
underestimate**, mitigated by phase 2's self-correction (re-drop oldest summary if budget still tight). This avoids
dual-field persistence complexity.

**tokenReduction overestimation**: if stage restoration shrinks a round's content, the corresponding roundFallback's
`tokenReduction` is still computed from pre-restoration `originalTokens` — actual savings < recorded value. This causes
`compactRounds` to **slightly over-compress** (safe direction), with mechanism 1/2 as backstop.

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

### Compressed Message Structure

```
UIMessage[0]: user (original request)
UIMessage[1]: user (completed stage summaries)
  "[Context summary of completed work stages]
   ### Stage 1: Create API endpoint
   ## Results
   - Created /src/routes/api.ts ...
   ### Stage 2: Add authentication
   ## Results
   - Added JWT middleware ...
   [End of stage summaries]"
UIMessage[2]: assistant (rebuilt)
  parts: [prefix text, write_todos(latest state), active stage raw parts...]
```

The model sees: **high-fidelity summaries** of completed stages + **full todos state** (knows where it is in the plan) +
**complete working context** for the current stage.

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

| Field                 | Type       | Purpose                                                                       |
| --------------------- | ---------- | ----------------------------------------------------------------------------- |
| `contextTokens`       | `number`   | LLM-measured total tokens at end of previous round (`step.usage.totalTokens`) |
| `compactedRoundCount` | `number`   | Round layer index: count of compressed compactable rounds                     |
| `compactedToolIds`    | `string[]` | Tool layer index: `toolCallId`s actually truncated by Tier 1                  |
| `compactedStageIds`   | `string[]` | Stage layer index: `anchorToolCallId`s with stage summary applied by Tier 2   |

**Four-field paired write**: must be updated together in the same `finalizeRound` call — they collectively describe the
same compression snapshot. The next round's startup performs all three-layer restoration in a single `restoreMessages`
pass:

```
restoreMessages:
  resolveRoundStatus (by compactedRoundCount → round layer)
  buildResult per-round:
    raw → restoreRoundCompactions (by compactedToolIds / compactedStageIds → tool + stage layers)
```

The full restoration is **eager** — it doesn't depend on runtime budget pressure, guaranteeing the initial message state
≡ what Rn's LLM saw at the last step.
