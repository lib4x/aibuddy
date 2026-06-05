# V4 Compaction Quality Benchmark

> Validates V4's "preserve decision quality, not information" thesis with measurable gates. Without this, M5 acceptance
> is "feels better" — uncheckable.

| Variants under test                                  |
| ---------------------------------------------------- |
| A — Baseline (no compaction, decision ceiling)       |
| B — V2 per-turn TurnReplacement (current production) |
| C — V4 decision-log                                  |

See [`.claude/design/compaction-v4-decision-log.md` §12](../../../../.claude/design/compaction-v4-decision-log.md) for
the design rationale, full metric definitions, and acceptance thresholds.

## 30-second overview

```
cases/<caseId>/case.ts     →  driver.runCase(case, variant)  →  results/<runId>.json
                                       ↓
                              runMatrix(cases) → results/summary__<id>.json (aggregate)
```

One case = one multi-turn agent task with deterministic ground-truth verification. Each case runs against all 3
variants; their metrics are then compared.

## Acceptance gates (V4 ships only if all pass)

| Metric                    | Threshold                                        |
| ------------------------- | ------------------------------------------------ |
| `outcomeCorrect` rate     | ≥ baseline × 0.95                                |
| `turnsToCompletion`       | ≤ baseline × 1.2                                 |
| `repeatToolCalls`         | ≤ baseline × 1.3                                 |
| `retriedFailedApproaches` | **= 0** (first-class `approach_failure` entries) |
| `prefixTokensAvg`         | ≤ baseline × 0.4                                 |

## Status

- ✅ Harness scaffold (types / variants / driver / scoring / CLI)
- ⏳ Case authoring (see `cases/README.md`)
- ⏳ M0.B: real agent-loop integration (driver `runCase` currently returns placeholder metrics — see TODO in
  `driver.ts`)
- ⏳ M0.C: V2 baseline runs captured before any V4 code lands

## Add a case

See [`cases/README.md`](cases/README.md).

## Run

```bash
# Full matrix (all cases × all variants)
pnpm tsx apps/server/scripts/benchmark/run.ts

# One case, all variants
pnpm tsx apps/server/scripts/benchmark/run.ts --case c4-bug-investigation

# One case, one variant
pnpm tsx apps/server/scripts/benchmark/run.ts --case c4-bug-investigation --variant v4
```

## Layout

```
benchmark/
  README.md         ← you are here
  run.ts            ← CLI entry
  driver.ts         ← runCase + runMatrix + aggregation
  variants.ts       ← 3 variant configs (baseline / v2 / v4)
  scoring.ts        ← reusable ground-truth criterion builders
  types.ts          ← BenchmarkCase / QualityMetrics / RunSummary
  cases/
    README.md       ← authoring guide
    index.ts        ← case registry (import + export array)
    <caseId>/
      case.ts       ← default-exports a BenchmarkCase
      fixtures/     ← optional
  results/          ← gitignored output (.json per run)
```

## Does NOT do

- **Run live external integrations** — no real Slack/Linear/GitHub calls. Cases use the workspace sandbox and local
  fixtures only.
- **Replace unit tests** — this measures end-to-end decision quality across long agent runs. Use unit tests for
  individual function correctness.
- **Tune prompts** — that's M2. Benchmark just measures; tuning happens elsewhere and is then re-measured here.
- **Estimate cost in real money** — `totalCost` field is informational; gating decisions are token/outcome based.
