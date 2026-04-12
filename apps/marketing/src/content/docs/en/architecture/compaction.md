---
title: Context Compaction
description:
  Three-tier progressive compression — round degradation, per-tool semantic truncation, and stage-aware / LLM
  summarization with offloading
lang: en
order: 7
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

The compaction orchestrator (`orchestrator.ts`) runs at agent startup via `prepareInitialMessages()`. It takes the full
message history and produces a compressed initial message array.

![Initial Message Preparation](/docs/images/agent-compaction-orchestrator.svg)

### Algorithm

```
1. Split messages into rounds: [{U₁,A₁}, {U₂,A₂}, ...] + tail [Uₙ]
2. Estimate total tokens (precise lastContextTokens + new message estimate)
3. If under budget → return all raw
4. If over budget → progressive compression:
   Phase 1: From oldest to newest, swap raw rounds for RoundSummary
   Phase 2: If still over → from oldest to newest, drop summary rounds entirely
5. Build ModelMessage[] + record roundFallbacks for runtime compaction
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

Phase 1 replaces rounds from oldest to newest until under budget. Phase 2 drops the oldest summaries if Phase 1 was
insufficient.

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

During long single-round executions (agent running 20+ steps), `toUIMessages` merges all assistant+tool messages into
**one** UIMessage. The traditional message-level cutoff cannot split within this single message's parts.

`write_todos` calls create natural **stage boundaries** within the parts. Stage-aware compaction leverages these
boundaries:

![Stage-aware Compaction](/docs/images/agent-compaction-stage.svg)

### Grouping Algorithm

`extractStageGroups()` (`stage-grouping.ts`) runs a state machine over the assistant UIMessage's parts:

- Each `write_todos` call where `displayTodo` (determined by `getDisplayTodo()`) changes marks a stage boundary
- Consecutive `write_todos` calls with the same `displayTodo` belong to the same group
- Groups with subsequent groups are marked `completed`; the final group is the active group

### Compression Flow

```
1. Find the assistant UIMessage in truncated messages
2. extractStageGroups → groups
3. No completed groups → fall back to traditional cutoff logic
4. For each completed group:
   a. Read persistent cache (key = last write_todos toolCallId in group)
   b. Cache miss → add to batch
5. Single LLM call to summarize all uncached completed groups
6. Write cache (fire-and-forget)
7. Rebuild messages: [prefix messages, stageSummaryMsg, rebuiltAssistant, suffix messages]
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
