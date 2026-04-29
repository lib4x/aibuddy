/**
 * Unit tests for `createCheckpointCapture` — the module-level closure that produces
 * the `CompactionCheckpoint` snapshot at the end of a round.
 *
 * Core invariant under test: the captured checkpoint's `compactedToolIds` and
 * `compactedStageIds` are the UNION of the prior round's checkpoint ids plus
 * this round's new runtime compressions — so id history accumulates across
 * rounds instead of being overwritten.
 *
 * See `createCheckpointCapture` doc in `agent-round.ts` for the full rationale.
 */

import { describe, expect, it } from "vitest";

import { createStepCompactor } from "../compaction/step-compactor";
import type { CompactionDeps } from "../compaction/types";
import { createCheckpointCapture } from "../agent-round";
import { EMPTY_COMPACTION_CHECKPOINT, type CompactionCheckpoint } from "../types";

function createDeps(): CompactionDeps {
  return {
    taskId: "test-task",
    storage: { read: async () => null, write: async () => {} },
    createModel: () => {
      throw new Error("should not be called");
    },
    contextWindow: 100_000,
    compactionModelId: "test-model",
    logger: {
      debug() {},
      info() {},
      warn() {},
      error() {},
      child() {
        return this;
      },
    },
  };
}

/** Build a compactor, then inject ids into its internal state to simulate runtime compression. */
function compactorWithState(toolIds: string[], stageIds: string[]) {
  const deps = createDeps();
  const compactor = createStepCompactor(deps, 0, []);
  // Access internal state via the exposed getters (compactedToolIds / compactedStageIds).
  // We can't push directly through getters, so go through the factory's options closure
  // by invoking prepareStep with a pre-populated scenario. But for a focused unit test,
  // we simulate by replacing the getter results via a test double.
  return {
    ...compactor,
    // Override getters via the object spread path — TypeScript allows since both are defined.
    get roundCompactedCount() {
      return 0;
    },
    get compactedToolIds() {
      return [...toolIds];
    },
    get compactedStageIds() {
      return [...stageIds];
    },
    get compactedRoundEntries() {
      return [];
    },
  };
}

describe("createCheckpointCapture", () => {
  it("first round (empty prior) — captured ids equal runtime state", () => {
    const compactor = compactorWithState(["T1", "T2"], ["S1"]);
    const capture = createCheckpointCapture(
      { summarized: 0, dropped: 0 },
      compactor,
      EMPTY_COMPACTION_CHECKPOINT,
    );
    const snap = capture();

    expect(new Set(snap.compactedToolIds)).toEqual(new Set(["T1", "T2"]));
    expect(new Set(snap.compactedStageIds)).toEqual(new Set(["S1"]));
    expect(snap.compactedRounds).toEqual({ summarized: 0, dropped: 0 });
  });

  it("union with prior — prior ids preserved + new ids added", () => {
    const prior: CompactionCheckpoint = {
      compactedRounds: { summarized: 1, dropped: 0 },
      compactedToolIds: ["T1", "T2"], // from Rn-1
      compactedStageIds: ["S1"],
    };
    const compactor = compactorWithState(["T3"], ["S2"]); // Rn's new

    const snap = createCheckpointCapture({ summarized: 1, dropped: 0 }, compactor, prior)();

    // Union preserves prior + Rn's new
    expect(new Set(snap.compactedToolIds)).toEqual(new Set(["T1", "T2", "T3"]));
    expect(new Set(snap.compactedStageIds)).toEqual(new Set(["S1", "S2"]));
  });

  it("dedup on id collision between prior and current", () => {
    const prior: CompactionCheckpoint = {
      compactedRounds: { summarized: 0, dropped: 0 },
      compactedToolIds: ["T1"],
      compactedStageIds: ["S1"],
    };
    // Simulated rare case: Rn re-records an id already in prior checkpoint.
    // E.g., a tool part present in multiple restoration passes (shouldn't normally happen).
    const compactor = compactorWithState(["T1", "T2"], ["S1", "S2"]);

    const snap = createCheckpointCapture({ summarized: 0, dropped: 0 }, compactor, prior)();

    // Set dedup: no duplicates
    expect(snap.compactedToolIds.length).toBe(new Set(snap.compactedToolIds).size);
    expect(snap.compactedStageIds.length).toBe(new Set(snap.compactedStageIds).size);
    expect(new Set(snap.compactedToolIds)).toEqual(new Set(["T1", "T2"]));
    expect(new Set(snap.compactedStageIds)).toEqual(new Set(["S1", "S2"]));
  });

  it("compactedRounds.summarized sums setup + runtime (unchanged semantics)", () => {
    const prior: CompactionCheckpoint = {
      compactedRounds: { summarized: 2, dropped: 0 },
      compactedToolIds: [],
      compactedStageIds: [],
    };
    const deps = createDeps();
    // Build a real compactor so roundCompactedCount is its real getter.
    const realCompactor = createStepCompactor(deps, 0, []);

    // setupCompactedRounds passed in is this round's setup-phase decision (already cumulative).
    // createCheckpointCapture adds runtime count on top of setup; does NOT read prior here
    // (because setupCompactedRounds already includes prior via resolveRoundStatus).
    const capture = createCheckpointCapture({ summarized: 3, dropped: 1 }, realCompactor, prior);
    const snap = capture();

    // runtime = 0 (no prepareStep calls), so summarized = setup = 3; dropped = setup = 1
    expect(snap.compactedRounds).toEqual({ summarized: 3, dropped: 1 });
  });

  it("defensive copy — snapshot immutable to later compactor mutation", () => {
    // Test double whose getters read mutable local vars so we can simulate state change.
    let currentTools = ["T1"];
    let currentStages = ["S1"];
    const fakeCompactor = {
      apply: async () => {
        throw new Error("not used in this test");
      },
      get roundCompactedCount() {
        return 0;
      },
      get compactedToolIds() {
        return [...currentTools];
      },
      get compactedStageIds() {
        return [...currentStages];
      },
      get compactedRoundEntries() {
        return [];
      },
    };

    const capture = createCheckpointCapture(
      { summarized: 0, dropped: 0 },
      fakeCompactor,
      EMPTY_COMPACTION_CHECKPOINT,
    );
    const snap1 = capture();

    // Mutate compactor's state after capture
    currentTools = ["T1", "T2"];
    currentStages = ["S1", "S2"];

    // snap1 unchanged — defensive copy preserved
    expect(new Set(snap1.compactedToolIds)).toEqual(new Set(["T1"]));
    expect(new Set(snap1.compactedStageIds)).toEqual(new Set(["S1"]));

    // A second capture reflects the new state
    const snap2 = capture();
    expect(new Set(snap2.compactedToolIds)).toEqual(new Set(["T1", "T2"]));
    expect(new Set(snap2.compactedStageIds)).toEqual(new Set(["S1", "S2"]));
  });
});
