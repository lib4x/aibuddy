# Compaction benchmarks (V6 rolling)

Two tools that calibrate and validate the read-path raw-window knob `RAW_WINDOW_BUDGET_RATIO` — they answer different
questions and run independently.

| Tool                      | Question                                                                                      | Cost                                                            |
| ------------------------- | --------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| `calibrate-raw-budget.ts` | What ratio balances prompt-cache hits vs. raw-window size, while keeping recency?             | Offline, deterministic, **free** (no model, no DB)              |
| `online-gate/`            | Does rolling compression at the chosen ratio hurt the agent's answers vs. an all-raw ceiling? | Online, **needs a provider API key** (runs the real agent loop) |

The split mirrors the compaction architecture: the ratio is a pure **read-side** selection knob (offline-computable from
per-turn token sizes), while answer quality depends on the **write-side** lossy fold (only measurable by running the
model). Calibrate the ratio offline; confirm it once online at the chosen value.

## Offline calibrator

```bash
pnpm --filter @aibuddy/server exec tsx scripts/benchmark/calibrate-raw-budget.ts
pnpm --filter @aibuddy/server exec tsx scripts/benchmark/calibrate-raw-budget.ts --window 200000 --ratios 0.2,0.25,0.3
pnpm --filter @aibuddy/server exec tsx scripts/benchmark/calibrate-raw-budget.ts --corpus ./real-turns.json
```

Replays the production selection core (`countKeptRawTurns`) over per-turn token sequences — synthetic profiles by
default, or real transcript token-arrays (`number[][]`) via `--corpus`. Reports, per ratio: Σ-change rate (= cross-turn
cache-boundary miss rate), raw-window tokens (p50/p95), and recency fidelity.

## Online outcome gate

```bash
pnpm --filter @aibuddy/server exec tsx scripts/benchmark/online-gate/run.ts
pnpm --filter @aibuddy/server exec tsx scripts/benchmark/online-gate/run.ts --case recall-fact --variant v6
```

Runs scripted multi-turn cases under `baseline` (rolling off, all-raw ceiling) and `v6` (rolling at the production
ratio), with in-memory repos + the real agent loop, and reports the gate: `v6.outcomeRate ≥ baseline × 0.95` **and**
`v6.contextLengthErrors == 0`. The agent model comes from the inline `TIER` constant in `runner.ts`; its provider key
must be in env.

## Does NOT do

- **No DB / Redis / BullMQ** — in-memory repos + inline-awaited fold.
- **No ratio sweep online** — outcome is ratio-insensitive; sweep offline, confirm online.
- **No real external integrations** — sandbox + local fixtures only.

> Type-checked by the server's `typecheck` script (`tsconfig.scripts.json`).
