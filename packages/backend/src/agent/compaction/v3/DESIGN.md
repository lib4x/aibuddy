# v3 — unified checkpoint compaction (PartMessage + snapshot/replay)

> **Naming**: `v3` is the directory/codename; the `CompactionEngineKind` literal is **`part`** (its summary unit is a
> part, vs the `turn` engine in `v1/`). "v3"/"part" refer to the same engine below.

> Status: **fully wired, opt-in**. Second `CompactionEngine` alongside `v1/` (`turn`, the default); `v2/` (segmented)
> was removed after v3 landed. Selectable via explicit `compactionEngine:"part"` (`createCompactionEngine` →
> `case "part"`); the rollout assigner never emits it, and v1 (`turn`) remains the default, so current behavior is
> unaffected. The FLOOR summarizer (`advanceSummary` = `createSummarizer`, reusing the turn-engine constitution +
> primary→fallback + static fallback + the shared `SUMMARY_OVER_BUDGET_NOTE` Σ-cap so the re-emitted-every-turn summary
> stays bounded on long tasks) is wired. The durable `SnapshotRepository` is wired at both composition roots (PG
> `task_compaction_snapshot` / desktop SQLite) → cross-turn restore + the iterative-summary chain persist. Isolated
> paths (subagent / chat / benchmark / tests) inject no repo → in-memory (re-derives from raw each turn).

## Head invariant — there is ONE compaction operation, not two

v3 has **no "turn engine" and no "step engine".** There is a single operation

```
compact(source, store, budget, caps):
    parts = reconstruct(source)               # UIMessage | ModelMessage → PartMessage[]
    view  = derive(parts, store, budget, caps) # the single operation (below)
    return project(view)                       # PartMessage[] → ModelMessage[]
```

run at **every LLM-call boundary** (turn-start preflight AND every step). The only things that vary per boundary are two
parameters — `source` and `cost` — never the logic, and never the _capability_.

| boundary                                       | `source`                                         | mint `cost`                                             | why                                                        |
| ---------------------------------------------- | ------------------------------------------------ | ------------------------------------------------------- | ---------------------------------------------------------- |
| **preflight** (`buildTurnInput`, off hot path) | UIMessage (raw, full)                            | **low** → mint freely (density)                         | before `agent.stream()`; LLM adds no in-turn latency       |
| **step** (`prepareStep`, hot path)             | ModelMessage (already-compacted prefix + growth) | **high** → prefer cheap; mint for gist / as last resort | LLM pauses the turn mid-flight — a cost, NOT a prohibition |

**Both boundaries CAN mint LLM.** `prepareStep` is async and may await an LLM (Hermes and CC both run full LLM
compaction mid-loop). The wall is not a prohibition — it makes minting at step _cost_ mid-turn latency. It is not a
capability gate: `cost` is a preference, not a `canMint` boolean.

Two things that would otherwise block step-minting are already handled:

- **latency** — a cost, and minting beats the alternative (hit the limit → `ContextLengthError` → error-recovery re-runs
  preflight, which pays the LLM cost anyway plus a restart).
- **determinism** — the universal rule (mint → `store.put`) makes step-minted content restore deterministically on the
  next re-derive, exactly like preflight. No step-specific hazard.

This is the same structure Hermes uses (one compaction function at three checkpoints). Hermes' mint cost is uniform
because it owns the loop; ours is higher at step because the AI SDK owns the loop and a mid-step LLM pauses the turn.
**Same logic, same capability, boundary-dependent cost.**

## `derive` — RESTORE first, then measure, then continue

Restore must precede the budget check: you cannot measure budget on raw parts — they ignore what is already compacted.
Restore is an UNCONDITIONAL first pass, not a budget-driven lever.

```
derive(parts, store, budget):
    # Phase 1 — RESTORE (unconditional, free): reconstitute "where we left off".
    #   Apply the advancing summary (collapse its covered prefix) + swap in every stored
    #   per-part compacted form. Only now do we have the TRUE current size.
    parts = applySummary(parts, store)                       # covered prefix → one summary part
    parts = parts.map(p => store.get(addressKey(p)) ?? p)    # swap in stored per-part forms

    # Phase 2 — MEASURE the true (post-restore) size.
    if tokens(parts) <= budget.trigger: return parts         # restore alone sufficed

    # Phase 3 — CONTINUE only if still over: apply NEW levers oldest-first, store each.
    for p in oldest-first(parts) while tokens(parts) > budget.stop:
        p = shrink(p) or dropToPointer(p)                    # compute + store(addressKey, form)
        # last resort: advance the summary to swallow more of the oldest prefix
    return parts
```

Why unconditional restore-all is correct: the conversation grows monotonically, so anything compacted in a prior pass is
still needed now — restoring every stored form is always safe and keeps compaction MONOTONIC (compacted stays compacted)
→ deterministic. In Phase 3, `shrink` picks trim vs LLM per the tool's own compactor + the `cost` context (preflight
mints freely; step prefers cheap); drop-to-pointer is the free, lossless, total fallback; advancing the summary is the
floor.

L2 read pattern: derive loads the task's store entries up-front (warm a `Map<addressKey, entry>`) and applies them in
Phase 1 — restore is a batch up-front projection, never a lazy per-part lookup inside a budget loop.

## Graded levers — the (rung × scope) grid

Compaction is TIERED on two axes. `derive` walks this grid oldest-first, picking the cheapest cell that meets budget
under the current `cost` context.

**Axis A — rung** (by in-context density × compute cost):

| rung | lever                                | in-context loss                   | cost          | recovery                   |
| ---- | ------------------------------------ | --------------------------------- | ------------- | -------------------------- |
| R0   | keep raw                             | none                              | 0             | —                          |
| R1   | restore / swap stored compacted form | small (gist kept)                 | 0 (store hit) | offload                    |
| R2   | drop-to-pointer                      | in-context removed (pointer only) | 0             | view_turn / view_tool_call |
| R3   | mint LLM compact / summary           | small (gist kept)                 | LLM           | offload                    |

R1 and R3 are the SAME rung at different cost (R1 = R3's cached result). R2 and R3 CROSS: at equal space saved, R2 is
cheaper but drops in-context gist, R3 is costlier but keeps it. Which wins depends on `cost` — preflight (mint cheap)
prefers R3 (keep gist); step (mint costly) prefers R2 (drop, recover on demand). This crossing is why v3 is FINER than
Hermes, whose cheap tier is just "deterministic one-liner (drops gist) → full LLM summary".

**Axis B — scope** (by coupling):

- **single part** — tools (self-contained; swap / drop individually).
- **whole turn-span** — text / reasoning (turn-internal coupling, e.g. the Anthropic reasoning signature; can only
  drop/summarize a WHOLE turn, never split).

### Our per-tool `compact` (the tool R3 lever) is better than Hermes' — keep it

Hermes' cheap prune replaces a tool result with a deterministic metadata one-liner (`[read_file] 1200 chars`), which
LOSES the content. Our per-tool `compact` (`ServerToolConfig.compact`, e.g. `tools/filesystem.compact.ts`) is richer and
stays as v3's tool R3 lever:

- **shape-preserving** — keeps the output schema (`FsReadFileOutput`…), replacing only content fields, so UI / model /
  tests keep consuming the same type (Hermes' one-liner breaks shape);
- **gist-keeping** — the LLM extracts purpose + key identifiers WITH line numbers + outline, not just metadata, so the
  agent often needn't re-read;
- **recoverable** — raw I/O offloaded; the compacted form carries the offload pointer;
- **per-tool registered** — each tool owns its compaction semantics (vs Hermes' central ~19-branch switch). Structured
  tools (grep/glob/ls) use a deterministic top-N slice (cheap, no LLM); unstructured (read/write/edit) use the LLM
  summary.

So the tool ladder in v3 is: R2 drop-to-pointer (cheap fallback) → R1/R3 per-tool `compact` (shape-preserving,
gist-keeping, recoverable). Do NOT regress this to a Hermes-style one-liner.

## Foundation — the only physical truths

1. **`task_message`** — immutable, append-only raw history. The keyframe source.
2. **snapshot store** — append-only, reusable across turns/tasks. Two kinds of entry: (a) content-addressed
   (`toolCallId` / content-hash) non-reproducible LLM outputs (tool-compacts, summaries) — the bulk; and (b) exactly ONE
   fixed-key runtime-metadata entry, `meta:calibration` (the cross-turn token-estimate offset). (b) is derived, not an
   LLM output — it rides here only because this is the sole durable, task-scoped, cross-platform store v3 already owns;
   it's a cheap optimization hint (a miss just falls back to a cold estimate), never load-bearing for correctness.

Everything else is pure derivation. **Decisions are never persisted — re-derived each time** from
`(raw, store, budget)`. This is why restore is cheap and why there is no stale-decision bug (decisions always track the
current budget). The one persisted `meta:calibration` offset is an accuracy hint, not a decision — losing it degrades
gracefully to raw estimation.

## Invariants (correctness contract)

1. **Source-independent addresses.** `reconstruct` from UIMessage and from ModelMessage yield the SAME address for the
   same logical content (tool → `toolCallId`; text → canonical-hash). This is what makes "one operation, two sources"
   sound. Guarded by the round-trip fidelity test.
2. **Round-trip faithful.** `project` (regroup → `convertToModelMessages`) preserves provider structure —
   tool-call/result pairing, reasoning signatures (see `__tests__/roundtrip-fidelity`).
3. **`derive` is pure** over `(parts, store, budget)` — deterministic, decisions not stored.
4. **Minting persists content.** The `mint` branch MUST `store.put`; otherwise the next `compact()` cannot restore it.
   `restore` / `dropToPointer` produce nothing new to store.

## Why preflight re-derives from raw (not "continue from the step view")

The step view is CHEAP-compacted (wall) — it holds pointer-drops, not summaries, and has pointer-ized the raw away.
Preflight's job is the BETTER (LLM) summarizing step couldn't do; to summarize well it needs the raw content, so it
reconstructs from `task_message`. Not wasteful: the store caches all previously-minted content, so preflight's `derive`
restores old summaries for free and only mints the new increment (iterative chain). Working from the pristine keyframe
each turn avoids compounding loss and stale (old-budget) decisions.

## What v3 sheds from v1/v2 (breaking free of the old structure)

| v1/v2                                           | v3                                               | reason                                           |
| ----------------------------------------------- | ------------------------------------------------ | ------------------------------------------------ |
| `onEnd` unconditional LLM precompact            | optional async **pre-warm** of the `mint` branch | minting must be threshold-gated, not append-time |
| `finalizeTurn` per-turn summarize enqueue       | **removed**; preflight mints on demand           | checkpoint model, not interceptor                |
| rolling lagged anchor keeps recent turns        | budget-gated `derive`                            | trigger by pressure, not by turn count           |
| `RAW_WINDOW_BUDGET_RATIO = 0.25` static ceiling | budget-driven boundary in `derive`               | ceiling tracks real pressure                     |
| step gates on `chars/4` estimate                | provider-real tokens + `-1` sentinel             | accurate, non-thrashing                          |
| message-id (`toUIMessages` re-mints)            | content addresses; no message id                 | source-independent, id-origin-problem gone       |

## Alignment with Hermes §10 defense tiers + gaps

Hermes deploys 6 tiers "lowest cost first". Cross-check against v3 (verified against our code):

| Hermes §10 tier (low→high cost)                                           | v3                                                                                                                                                    | status          |
| ------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | --------------- |
| **层1** tool output cap **AT EXECUTION** (root cause; ~80% of tail bloat) | `read_file` limit=500 · `grep` maxMatches=1000 · `glob` maxResults=1000 · `execute` head+tail 30K (`capShellOutput`) · search tools maxResults        | ✓               |
| **层2** estimation accuracy (flat image + tool_call envelope)             | `estimateTokens` (flat image ✓, per-message/block ✓)                                                                                                  | ✓               |
| **层3** cheap prune (dedupe + deterministic one-liner, no LLM)            | R1 restore + R2 drop + deterministic slice (grep/glob/ls)                                                                                             | ✓ (finer)       |
| **层4** historical media strip (modifies payload)                         | `stripHistoricalMedia` (compact.ts) replaces pre-latest images + non-path inline files (audio/video/pdf) with a text placeholder; path-file refs kept | ✓               |
| **层5** provider-reject → force compact                                   | `ContextLengthError` → error-recovery re-preflight                                                                                                    | ✓               |
| **层6** admit failure                                                     | `derive` `exhausted` (implicit)                                                                                                                       | ~ make explicit |

Gaps to close: none open. **层1** (tool-output cap at execution) is now closed across the core tools —
`read_file`/`grep`/`glob`/search were already capped; `execute` (shell) gained a head+tail 30K cap (`capShellOutput` in
`shell.tool.ts`), the last uncapped high-volume source. This is a tool-layer defense (upstream of the engine), so it
lives in the tools, not v3.

Real-token calibration (Hermes §1.2 real-usage-first) — **DONE** (within-turn + cross-turn):

- **Model.** `compactor-state` no longer gates on a full re-estimate — it keeps a
  `calibration offset = realMessageTokens − lastSentEstimate` (real = `usage.inputTokens` − overhead, message-token
  space). All budget comparisons (gate AND `continueToBudget` measure/stop/exhaustion, via `DeriveOptions.tokenOffset`)
  use `estimate + offset`, so detection AND reduction target the real size. Because the bulk (old, unchanged parts)
  estimates deterministically the same, its error cancels in the offset and only the new increment is pure estimate:
  `E + offset = realAnchor + Δ`.
- **Within-turn (step→step):** `StepCompactor.observeUsage(usage.inputTokens)` (called from `agent-loop`'s `onStepEnd`)
  refreshes the offset each step → next step anchors on real + estimates only the new tool output.
- **Cross-turn (turn→turn):** the offset is persisted at the terminal step (`StepCompactor.persistCalibration` →
  `CALIBRATION_KEY` in the durable store) and seeded back at the next turn's preflight
  (`compact({ seedCalibration: true })`) → preflight anchors on the prior turn's last real usage + estimates only the
  new user input. Offset lives in message-token space, so it's portable across turns even if model/overhead change.
- v1/v2 implement neither `observeUsage` nor `persistCalibration` (optional) → unaffected; they still gate on the full
  estimate.

Deliberately NOT in v3 (out of scope by design, not oversights):

- **Tool-output dedup (层3 dedupe).** Marginal over v3's oldest-first drop under a pressure-triggered model (the older
  duplicate is dropped first anyway); the per-tool shape-preserving `compact` already shrinks re-read content. Not worth
  a separate pass.
- **Hermes heavy handoff framing (§1.6 SUMMARY_PREFIX / END-marker / "latest WINS").** v3 uses the SAME minimal framing
  as v1 — a `## Task Context` header (`makeSummaryPart` / `TASK_CONTEXT_HEADER`), stored headerless, added at render,
  stripped back off when folding a prior summary. The "respond to the newest message" cue is structural (current user
  turn sits at the tail, after the head summary). The project deliberately did NOT adopt Hermes's stronger
  anti-injection framing; do not add it here without changing v1 too, or v3 becomes the lone diverging engine.

## 8-layer structure

```
L0  v3/part-message.ts             PartAddress + PartMessage types + canonicalize + hashText (node:crypto)
L1  v3/reconstruct.ts             reconstructPartMessages(UI|Model) + regroup + project
L2  v3/snapshot-store.ts          content-addressed store (reuse task_tool_compaction + summaries)
L3  v3/levers.ts                  R1 swap(restore) / R2 dropToPointer / R3 mint — each declares needsLLM.
                                  R3 for tools REUSES the existing shape-preserving per-tool ServerToolConfig.compact
                                  (do not regress to a Hermes one-liner). R3 for text/reasoning = whole-turn summarize.
L4  v3/derive.ts                  the single oldest-first budget pass over (parts, store, budget, caps)
L5  v3/compactor-state.ts         three-state sentinel + anti-thrash (shared by both boundaries)
L6  v3/compact.ts                 the unified compact(source, store, budget, caps)
L7  v3/engine.ts                  CompactionEngine: buildTurnInput → compact(caps.mint=true, source=UI)
                                                    stepCompactor → compact(caps.mint=false, source=Model)
                                                    finalizeTurn  → no-op (or async pre-warm)
                                                    summarize     → no-op
    v3/__tests__/                 roundtrip fidelity · derive determinism · cross-turn restore · anti-thrash
```

## Build order (bottom-up, each independently testable)

- **P0** — scaffold: this DESIGN + inert `engine.ts` (passthrough). ← _current_
- **L0** — `part-message.ts` (pure types + canonicalize). Zero-risk foundation. Ship first.
- **L1** — `reconstruct.ts` + round-trip fidelity gate (extend the existing test).
- **L2** — snapshot store (content-hash keying over `task_tool_compaction`).
- **L3/L4** — levers + `derive` (pure; determinism + cross-turn-restore tests).
- **L5** — compactor state (sentinel + anti-thrash).
- **L6/L7** — `compact()` + engine adapter (thin).
- **wire** — `CompactionEngineKind: "part"` + `createCompactionEngine` branch; A/B vs `turn`.

## Open decisions (settle during build)

1. **Summary storage.** Summaries into the same content store (content/anchor keyed) vs. reuse `task_compaction`.
   Leaning: content store for tool-compacts; summaries keyed by summarize-anchor.
2. **Boundary stability (cache).** `derive` re-decides each turn → boundary may drift → prompt- cache misses. OPTIONAL:
   snapshot the boundary anchor (hysteresis) for cache stability. This is an optimization, NOT correctness — keep it
   separate from the pure `derive`.
3. **How eagerly should step mint?** Step CAN mint (async `prepareStep` + mint→persist makes it safe and deterministic).
   It's a cost tuning, not a capability question: default to cheap (drop-to-pointer is a free lossless total fallback)
   and let preflight / async pre-warm own most minting; but allow step to mint for gist-preservation or as a last resort
   before failing. The knob is _when the mid-turn latency is worth it_, not _whether it's allowed_.
