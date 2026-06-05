# Benchmark Cases

Each benchmark case is a directory under this folder:

```
cases/
  c4-bug-investigation/
    case.ts        # default-exports a BenchmarkCase
    fixtures/      # optional: seed files / DB state
    README.md      # optional: case rationale
```

## Authoring a case

```ts
// cases/c4-bug-investigation/case.ts
import { allOf, containsAtLeast, fileExists } from "../../scoring";
import type { BenchmarkCase } from "../../types";

const c4: BenchmarkCase = {
  caseId: "c4-bug-investigation",
  description: "HITL awaitingUserInputAt badge not cleared after resume",
  primaryDecisionTypes: ["strategic", "recall"],
  userPrompt:
    "Investigate why the awaitingUserInputAt badge in the task detail page " +
    "intermittently stays after a HITL resume. Locate the root cause and fix it.",
  maxTurns: 18,
  checkGroundTruth: allOf([
    {
      name: "answer-cites-clear-trigger-point",
      check: containsAtLeast(["awaitingUserInputAt", "clear", "resume"], 3),
    },
    {
      name: "fix-touched-orchestrator",
      check: fileExists("apps/server/src/services/task-orchestrator.ts"),
    },
    // Add more criteria as needed — every criterion must pass for outcomeCorrect = true.
  ]),
};

export default c4;
```

Then register in `cases/index.ts`:

```ts
export const CASES: readonly BenchmarkCase[] = [(await import("./c4-bug-investigation/case")).default];
```

## Case design rules

1. **Stable identifier** — `caseId` is the directory name and shows up in `results/` filenames. Renaming breaks
   historical comparison.
2. **Decision types** — pick the 1-3 decision types the case primarily stresses (`tactical` / `strategic` / `recall` /
   `synthesis` / `completion`). Drives report breakdowns.
3. **Max turns** — cap based on observation. A 10-turn case that runs 30 turns is signal (something went wrong) but the
   cap exists to bound cost. Recommend 1.5-2x the expected turn count.
4. **Ground truth must be deterministic** — `containsText` over LLM output is fragile; prefer `fileExists` /
   `toolCalledMatching` / regex-on-output. If you must check natural-language content, use `containsAtLeast` with
   redundant terms (≥ 3 of 5 keywords) so one phrasing variation doesn't fail the run.
5. **Setup must be variant-symmetric** — `buildSeedMessages()` returns the same messages regardless of variant. Variant
   only affects compaction; cases are baseline-blind.
6. **No live external state** — cases must be reproducible. No real Slack sends, no MCP calls to live services, no
   GitHub mutations. Use the workspace sandbox and local fixtures.

## Running

```bash
# All cases × all variants
pnpm tsx apps/server/scripts/benchmark/run.ts

# Specific case × specific variant
pnpm tsx apps/server/scripts/benchmark/run.ts --case c4-bug-investigation --variant v4

# All variants for one case (sanity check)
pnpm tsx apps/server/scripts/benchmark/run.ts --case c4-bug-investigation
```

Results land in `apps/server/scripts/benchmark/results/<runId>.json` (gitignored).
