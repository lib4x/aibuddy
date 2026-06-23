---
title: Context Compaction
description:
  The message stream is never rewritten — it stays pure raw, append-only, forever. Everything compacted lives in
  projections, a rolling summary folded one turn at a time plus retrievable snapshots, so nothing compressed is ever
  lost. Recency protection lives in the read path, not the fold.
lang: en
order: 9
---

## The message stream is never rewritten

A 20-step agent run with file reads, grep, and code execution routinely reaches 100K+ tokens. Letting it grow overruns
the model's context window; rewriting history in place to shrink it loses information the agent may still need and
shatters the prompt cache. V6 resolves the tension with one structural commitment: the raw conversation is **append-only
and never edited**, and all compression lives in **projections** computed from it.

Three iron laws follow, and every other decision is downstream of them:

1. **`task_message` is pure raw, append-only, never rewritten.** It is the single source of truth for recovery. Every
   compacted form lives in a projection (a separate table, or in-process working state) — never back in the stream.
2. **The in-loop layer has no message ids and never exports a position.** `prepareStep` receives `ModelMessage[]` (the
   AI SDK `CoreMessage` shape, which carries no id); `toUIMessages` re-mints a fresh `generateId()` for each; the
   current turn's new steps aren't persisted yet, so they have no DB id at all. In-loop is a closed, id-free,
   position-only world.
3. **Durable anchors use real DB ids only, computed only at the turn boundary** (`onFinish`, where `ctx.history` carries
   real ids). The in-loop position state is ephemeral; if it dies, the next turn re-projects it from raw and self-heals.

Law 2 is the keystone. It **structurally** confines the "no id" problem to the in-loop layer; the DB layer is always
id-keyed, so the two coordinate systems never cross. The bugs that plagued earlier designs were all violations of one of
these three laws.

All compaction logic lives in `@zapvol/backend/src/agent/compaction/`.

---

## Two levers on one axis

The common misframing is "compaction versus cache". Pure raw actually has the **highest hit rate** — it is append-only,
the prefix never changes, every cross-turn call hits. Raw's real problem is **size**: each call re-reads an ever-growing
history at the cache-read price, and eventually overflows the window. So compaction does not exist to "win cache" — it
exists to **hold size down and avoid overflow**, and it pays a little cache to do so.

Compaction and prompt cache are two levers on the same axis, and the objective is the **sum** of both costs minimized,
not the extreme of either.

| Lever        | What it does                         | Constraint                                  |
| ------------ | ------------------------------------ | ------------------------------------------- |
| Compaction   | Shrinks prompt size; always applied  | Bounded by information loss                 |
| Prompt cache | Re-reads a sent prefix at read price | 5-minute TTL; 1.25× write premium on a miss |

Sonnet 4.6 pricing (2026): input $3.00/M, cache-write $3.75/M, cache-read $0.30/M. Break-even `3N = 3.75 + 0.3(N-1)`
solves to N ≈ 1.28 — a prefix must be read at least twice to net positive. That single number drives where breakpoints
go and why the summary must stay stable across a turn (see [Budget](#budget-trigger-and-stop) and
[Eager write, lagged read](#eager-write-lagged-read)).

Cache benefit splits into two layers, and they matter very differently:

- **Within-turn (dominant, window-independent).** A turn has S steps (often 10–20). The `[system + Σ + raw window]`
  prefix is fixed for the turn, so step 1 writes it once (1.25×) and the remaining S−1 steps all read at 0.10×. The
  protecting invariant: **Σ does not change within a turn.** If every step re-summarized and rewrote the prefix, this
  benefit would vanish.
- **Cross-turn (marginal, window-dependent).** At a turn boundary Σ changes (`Σ@a_{N-1} → Σ@a_N`), invalidating the
  `[system + Σ]` segment and paying to rewrite the delta. A narrower raw window folds more often, so it misses at the
  boundary more often.

Both layers already capture the within-turn win; the only knob is boundary-rewrite frequency versus how large the raw
window P gets. That is the "size ↔ cache" axis — the question is never _whether_ to cache, only _where on the axis to
sit_. See [Cache vs Compression](/docs/en/context-engineering/compaction) for the axis in the abstract.

---

## What a folded turn gives the agent

The plumbing (anchors, tables, cache, lag tolerance) is downstream; this is the product. After a turn is folded, the
content the agent sees must satisfy two distinct goals, met by two distinct mechanisms:

- **Information density** — conclusions, current state, and concrete data values inline, so the agent **does not
  re-fetch**.
- **Avoid redundant work** — a map of what was already read, run, and failed, so the agent **does not re-read, re-run,
  or repeat a dead end**.

These are not the same thing, and conflating them is how narrative summaries drift into uselessness. V6 splits them
across two layers with different provenance:

| Layer     | Field     | Produced by                                                                             | Property                                   |
| --------- | --------- | --------------------------------------------------------------------------------------- | ------------------------------------------ |
| Map layer | `touched` | **Deterministic extraction** from tool-call inputs (`extractTouched` in `turn/fold.ts`) | Exact, zero-LLM, drift-free across N folds |
| Narrative | `summary` | **LLM**, incremental (`prev.summary` + this turn, via `aiGenerateText`)                 | Requires understanding; only an LLM can    |

The payload is exactly these two fields:

```
RollingSummaryPayload = {
  summary  // CC-style 9-section narrative: intent / concepts / files / errors &
           // failed attempts / problem-solving / all user messages / todo /
           // current state / next step (with references). LLM, incremental.
  touched  // deterministic "already read / searched" resource map,
           // each entry carrying a view_turn(assistantId) recovery anchor.
}
```

`renderRollingSummary` turns this into the `## Task Context` block at the head of every prefix, with a
`### Resources Already Examined (do NOT re-read)` list whose entries each carry a `view_turn(assistantId)` anchor.

**Density is layered, not flattened.** Recent turns (the raw window) stay full-fidelity verbatim; folded turns (Σ) keep
distilled conclusions with key values inline and large outputs reduced to a `view_turn` handle; reasoning and filler are
dropped. Distance is what trades fidelity for a handle — the summary is never asked to carry everything.

**Drift has three defenses.** Rolling re-compresses `prev Σ + new turn` every fold, so over N folds early information
can decay telephone-game style. Against that: (1) the map layer doesn't drift (deterministic extraction); (2) the fold
prompt carries a sticky constraint — `facts` may not be deleted unless explicitly superseded; (3) raw is the backstop —
if something drifted, `view_turn` re-reads the original, and an over-budget Σ is force-recompacted in the next normal
fold.

**Reasoning is dropped, not preserved.** The model does not re-read its own prior-turn thinking, and Anthropic permits
deleting earlier-turn thinking blocks. So fold input strips reasoning from every completed turn; the only thinking kept
is the _current in-progress turn's_ `thinking ↔ tool_call` binding, until that turn's tool loop closes.

---

## The prefix at any turn start

`buildTurnInput` assembles the prefix from persisted artifacts in one pass — it does not "restore" a prior state
machine, it **rebuilds**:

```
buildTurnInput =
    [ system prompt ]
  + [ rolling summary Σ ]    ← task_compaction, closest committed generation at or before the anchor;
                               covers all history through the anchor turn
  + [ raw window W ]         ← the most-recent completed turn(s), verbatim (recency protection)
  + [ in-progress tail ]     ← current user message + any in-flight assistant
```

Anchor selection and slicing use pure ids only, so they are always resolvable in an append-only stream:

1. `anchor = pickReadAnchor(messages, { keepRawTurns, rawBudget })` — the id of the assistant message `keepRawTurns`
   turns back from the newest completed turn.
2. `Σ = compactionRepo.findSummaryAtOrBefore(taskId, anchor)`.
3. `splitIdx = messages.findIndex(m => m.id === Σ.assistantId) + 1`; the raw window is `messages.slice(splitIdx)`.

`pickReadAnchor` is a pure function with a floor and a ceiling:

- **Floor — `RAW_WINDOW_KEEP_TURNS` (1).** The most-recent completed turn always stays raw, regardless of size. An
  oversized recent turn is compacted _inside_ by the in-loop layer, never dropped here.
- **Ceiling — `RAW_WINDOW_BUDGET_RATIO` (0.25).** Beyond the floor, keep adding older turns while their cumulative
  tokens fit `trigger × 0.25`. Keeping several small turns raw means Σ changes less often, which makes the boundary
  cache miss rarer. The constraint `RAW_BUDGET ≪ trigger` leaves room for the current turn's own step working set.

If there are at most `keepRawTurns` completed turns (cold start / single turn), `pickReadAnchor` returns null, no
summary is loaded, and the prefix is just `[raw window] + [tail]` — a legal, summary-free shape.

**Lag tolerance is free.** `findSummaryAtOrBefore` returns the closest committed generation _at or before_ the anchor.
If the generation anchored at the boundary isn't committed yet (an eager fold is still running), it returns the
next-older committed one — the raw window simply widens. The read never blocks and never duplicates: the summary covers
`≤ anchor`, the raw window starts after the summary's actual anchor.

---

## Eager write, lagged read

Recency protection lives in the **read** path, not the **fold**. The write side is minimal; the read side is where the
policy lives — exactly symmetric to the tool layer (`onToolCallFinish` eagerly writes the store; the runner decides at
read time what to apply, keeping recent turns raw).

**Write — eager fold-self.** At the end of every turn, `runCompactionJob` folds the **just-completed turn** (`R_n`) into
its own generation, anchored at `R_n`. The driver, in `turn-job.ts`:

1. `upsertJob(taskId, assistantId)` — the UNIQUE row is the idempotency lock; if already `ready`, return.
2. **Ordering check.** To fold `R_n` incrementally we need the summary covering its predecessor `R_{n-1}`, written by
   `job(R_{n-1})`. So require `job(prev)` to be `ready`; if not, `markPending` and throw `DeferredFoldError` (BullMQ
   retries with backoff; the desktop inline queue logs and drops). The first turn has `prev = null` — no dependency, it
   folds `R_1` from an empty summary.
3. Reconstruct `R_n`, load `prevSummary` via `findLatestSummary` (which the ordering gate guarantees is exactly
   `R_{n-1}`'s generation), `foldTurnIntoSummary`, and atomically `commitSummary` anchored at `R_n`.

**Read — lagged anchor.** The fold for `R_n` exists the moment `R_n` ends, but `pickReadAnchor` deliberately selects the
anchor one turn back, so `R_n` stays raw. The steady-state prefix at the start of turn N+1:

```
[ system ] + [ Σ@a_{N-1} ] + [ R_N raw ] + [ user_{N+1} ]
              └ covers R_1..R_{N-1}     └ recency window (pickReadAnchor)
```

The win is wall-clock budget. `Σ@a_{N-1}` was folded at the end of turn N−1; it is not needed as a live anchor until the
start of turn N+1 — a full turn of generation later. Each fold therefore has roughly one whole turn to land before it is
read, and if it lags past that, the window simply widens by one more raw turn. Walked from cold start:

| Turn | Completed turns at start | `pickReadAnchor` | Prefix                                                                  |
| ---- | ------------------------ | ---------------- | ----------------------------------------------------------------------- |
| 1    | 0                        | null             | `[system] + [user1]`                                                    |
| 2    | 1 (`R_1`)                | null (= floor)   | `[system] + [R_1 raw] + [user2]` (R_1 kept raw even if `Σ@a1` is ready) |
| 3    | 2 (`R_1, R_2`)           | `a1`             | `[system] + [Σ@a1] + [R_2 raw] + [user3]`                               |
| N+1  | N                        | `a_{N-1}`        | `[system] + [Σ@a_{N-1}] + [R_N raw] + [user_{N+1}]`                     |

This is also why a turn re-projects to the same shape rather than inheriting state: turn N+1 reads `R_N`'s **full raw**
from the stream (law 1), not turn N's compressed view. "Alignment" is re-projection from a shared raw source, not state
inheritance — which is what lets any interruption self-heal.

---

## Surviving one huge turn

The fold handles cross-turn accumulation. A single turn that balloons past the budget on its own (a deep ReAct loop, a
huge tool dump) is handled **in-loop** by the step runner, which re-projects from raw on every step and applies stored
tool compactions — no in-memory state to restore.

The tool layer is the one place that _can_ be durable and id-keyed in-loop, because `toolCallId` lives in message
content and survives the `ModelMessage` round-trip (unlike message ids, which `toUIMessages` re-mints). So tool
compaction state lives in a durable store keyed by `toolCallId` (`task_tool_compaction`), not an in-memory map that
needs serializing to survive a crash or HITL pause.

- **`createToolCompactor`** — pure mechanism, zero policy. `compact(toolCallId, rawPart)` runs the tool's own compactor
  (cheap model), offloads the raw I/O, and writes the store (with a write-through cache).
  `findCompactedPart(toolCallId)` reads the compacted form back.
- **`createOnToolCallFinish`** — the eager-write driver. When a tool finishes over `TOOL_PRECOMPACT_THRESHOLD` (2500
  tokens), it calls `compact()` in the tool-execute gap (off the critical path) and races an `AbortSignal` so a
  cancelled task never waits on the compaction LLM.

`createStepRunner.apply` runs on each `prepareStep`, escalating only under budget pressure:

| Phase | Action                                                                                                               | LLM |
| ----- | -------------------------------------------------------------------------------------------------------------------- | --- |
| 0     | `≤ trigger` → return raw unchanged                                                                                   | No  |
| 1     | `> trigger` → swap in stored compactions oldest-first (`findCompactedPart`) down to `stop`, keeping recent turns raw | No  |
| 2     | Still over → minimal `dropTools` fallback (oldest-first placeholder, no protection)                                  | No  |
| 3     | Still over → throw `ContextLengthError` to the main loop (switch to a larger window or abort)                        | —   |

The LLM-calling work is all in the eager **precompute** path (`onToolCallFinish`); the runner itself does no LLM call —
it reads deterministic stored forms, so the same raw plus the same store yields a byte-identical prefix that preserves
cache hits. The cross-turn `R_N` raw window is the prefix and is structurally not breakable in-loop; it gets compacted
only once it slides out of the window and the next fold absorbs it.

---

## Compaction is not loss

Every compacted or dropped form is recoverable, because the raw source never goes away:

- **Source of truth.** `task_message` is pure raw and never deleted, so any folded or compacted content is recoverable
  by re-reading that turn.
- **`view_turn(assistantId)` — live.** Each `touched` entry and each `### Resources Already Examined` line carries a
  `view_turn` anchor; the agent re-reads the full raw turn when the narrative is insufficient. This is the recovery
  channel that ships today (`view-turn.tool.ts`).
- **`view_tool_call(toolCallId)` / offload-by-ref — not yet built.** Precise single-call retrieval (the call's input +
  output) keyed by `toolCallId`, plus a text-hash snapshot index, are part of the offload layer and not landed. Until
  then, a large folded output has its lossy distillation plus the whole-turn `view_turn` fallback. The tool compactor
  already writes an `offloadRef` pointing at the raw I/O, so the storage seam exists.

---

## Data model

Four tables, with a clean split between the raw source and its projections:

| Table                  | Role                                                                                | Shape                                                                                           |
| ---------------------- | ----------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `task_message`         | Source of truth / recovery source / `view_turn` data source — pure raw, append-only | user / assistant / meta rows                                                                    |
| `task_compaction`      | Rolling-summary projection — one row per fold, append-only                          | `{ taskId, assistantId (anchor turn), payload: { summary, touched }, fallbackTier, createdAt }` |
| `task_compaction_log`  | Async fold job state machine + the basis for lag absorption                         | `pending → processing → ready → failed`, keyed by `(taskId, assistantId)`                       |
| `task_tool_compaction` | The `createToolCompactor` store, keyed by `toolCallId`                              | `(taskId, toolCallId)` upsert + `payload` jsonb (compacted `ToolPart`) + `offloadRef`           |

`task_compaction` holds **only committed (ready) folds** — a row is inserted solely on `commitSummary` success, and
pending/processing/failed live in `task_compaction_log`. That is why `findLatestSummary` is just "highest id for this
task", and `findSummaryAtOrBefore` joins `task_compaction.assistantId → taskMessage.sequenceNumber` and takes the latest
at or before the boundary — neither needs a status filter.

In-process (not a table): the in-loop tool compactor's write-through cache, plus the `pickReadAnchor` computation — all
ephemeral, all re-derivable from raw plus the store.

---

## Budget: trigger and stop

The budget is parameterized to "survive N steps without re-triggering":

```
W_eff   = contextWindow − W_system − W_tools − OUTPUT_RESERVED_TOKENS
BUFFER  = STEP_BUFFER_COUNT × POST_PRECOMPACT_TOOL_CAP = 5 × 8000 = 40K
trigger = W_eff − BUFFER     // exceed → compaction fires
stop    = trigger − BUFFER   // compact past this; hysteresis prevents flapping
```

| Window                            | W_eff | trigger | stop | Utilization |
| --------------------------------- | ----- | ------- | ---- | ----------- |
| 200K (Sonnet 4.6 / Opus 4.8)      | 177K  | 137K    | 97K  | 69%         |
| 1M (Sonnet 4.6 [1M] / Gemini 2.5) | 977K  | 937K    | 897K | 94%         |

After each trigger, BUFFER leaves a 5 × 8K headroom, so the next 5 steps stay below trigger as long as each adds no more
than one max-tool output. `W_system` and `W_tools` default to 10K / 5K but are overwritten at turn start with the
measured `systemTokens` / `toolsTokens`, so the real budget tracks the actual prompt. Changing `STEP_BUFFER_COUNT` or
`POST_PRECOMPACT_TOOL_CAP` recalibrates BUFFER automatically.

`computeBudget` runs once per turn start; the same turn's steps reuse the result (the window doesn't change), which is
also what keeps Σ stable within a turn.

---

## Bounding the rolling summary

A long task makes Σ grow without bound — it gets re-rendered into the prefix every turn and inflates fold input. Both
sides of `prev.summary + this turn's raw` are capped:

- **Summary side.** `fold-llm.ts` measures `estimateTokens(prev.summary)`; over `SUMMARY_BUDGET_TOKENS` (4000) it passes
  `overBudget` to the fold prompt, which then carries a hard "compress it" instruction. Because the fold rewrites the
  whole summary every turn, this recompaction happens inside the normal fold — no extra LLM call. The fold system prompt
  also carries a standing "bounded growth" rule (keep sticky facts / failures / state / next-step, compress the rest).
- **Raw side.** `formatTranscript` truncates each tool's output to `MAX_TOOL_OUTPUT_CHARS` and input to
  `MAX_TOOL_INPUT_CHARS`, with a `…[truncated N chars; view_turn to recover]` marker. The fold wants tool _conclusions_,
  not raw bytes, so truncation barely costs summary quality, and the original is still `view_turn`-recoverable. Dialogue
  text parts are not truncated.

---

## Failure, HITL, crash — self-heal

- **In-loop state is ephemeral.** A HITL pause, abort, or crash mid-turn loses the in-loop working state harmlessly.
- **Durable Σ is unaffected by interruption.** Folds happen only at the turn boundary, never mid-turn.
- **Resume re-projects.** On resume, the next turn rebuilds from `task_message` raw plus `task_compaction`'s
  `Σ@a_{N-1}`; if the working set is over trigger, the in-loop runner re-applies stored tool compactions (and re-runs an
  eager precompact if a tool is still uncompacted). Because the tool store is durable and keyed by `toolCallId`, there
  is nothing to serialize across a `stream()` boundary.
- **No skipped turns.** The `(taskId, assistantId)` UNIQUE key plus the `findPrevAssistantId` ordering check (turn N's
  fold waits for N−1 to be ready) guarantees the rolling chain has no gaps.

### Editing the conversation

The product allows editing only the **last** message. A folded message is never the last (the fold lags at least one
turn, so `Σ@anchor` with `anchor ≤ a_{N-1}` never covers editable content). So editing the tail never invalidates a
durable Σ, the anchor never dangles, and the in-loop ephemeral compaction for that turn is simply re-projected from the
new raw. An explicit guard rejects editing any message at or before the latest fold anchor — automatically satisfied
today, written down so a future "edit the last N" relaxation can't silently break Σ.

---

## Terminology — turn vs step

| Term | Meaning                                                                 | Owner                  |
| ---- | ----------------------------------------------------------------------- | ---------------------- |
| turn | A `(user, assistant)` message pair persisted in DB                      | This system            |
| step | One LLM call plus its tool invocations within a single `agent.stream()` | AI SDK `ToolLoopAgent` |

One turn corresponds to one or more `agent.stream()` calls — a HITL pause/resume splits a turn across invocations — and
a single `agent.stream()` contains M steps. The fold operates at turn granularity; the in-loop runner operates at step
granularity.

---

## Related reading

- **[Cache vs Compression](/docs/en/context-engineering/compaction)** — the size ↔ cache axis in the abstract, and the
  industry survey of trigger / preservation / recovery strategies this implementation sits within.
- **[Memory Design](/docs/en/context-engineering/memory-design)** — what persists outside the window doesn't need to be
  compressed, only retrieved; complements the rolling summary.
- **[Tools](/docs/en/agent/tools)** — `view_turn` is a tool; the tool compactor calls each tool's own compactor hook.

## Sources

- [Effective Context Engineering for AI Agents](https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents)
  — Anthropic, 2026
- [Compaction](https://platform.claude.com/docs/en/build-with-claude/compaction) — Anthropic, Claude API docs
