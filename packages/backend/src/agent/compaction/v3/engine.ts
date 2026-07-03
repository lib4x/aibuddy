/**
 * v3 (unified checkpoint) engine adapter — the threshold-gated CHECKPOINT model.
 * See ./DESIGN.md for the full spec.
 *
 * Both checkpoints call the ONE `compact` operation (L6), differing only in source + preferShrink:
 *   - `buildTurnInput`      → PREFLIGHT: compact({ source: ui,    preferShrink: true  }) — off the
 *                             hot path, so it may mint (shrink) for gist.
 *   - `createStepCompactor` → STEP:      compact({ source: model, preferShrink: false }) — hot path,
 *                             prefers cheap drop; escalates to ContextLengthError when exhausted
 *                             (matches the agent loop's error-recovery contract).
 *   - `finalizeTurn` / `summarize` → NO-OP. v3 has no eager turn-end enqueue and no background job;
 *     compaction is synchronous at the next preflight.
 *
 * The `SnapshotStore` + `CompactorState` are created once per engine instance and SHARED across
 * `buildTurnInput` + every step of the turn (intra-turn restore + sentinel continuity).
 *
 * WIRING: v3 IS selectable (explicit `compactionEngine:"part"`), the floor summarizer
 * (`advanceSummary` = `createSummarizer`) IS wired, and the durable `SnapshotRepository` IS wired
 * at the composition roots (server `task-orchestrator`, desktop `agent-handler`) → cross-turn
 * restore + the iterative-summary chain persist. The ISOLATED paths (subagent / chat / benchmark /
 * unit tests) inject no repo → `createSnapshotStore` runs in-memory (correct within a turn,
 * re-derives from raw each new turn); the warn below flags that so it can't reach a long-horizon
 * run unnoticed. v3 stays opt-in (the rollout assigner never emits it).
 */

import type { ModelMessage } from "ai";

import { asUIMessages, type ZapvolMessage } from "@zapvol/common";

import { ContextLengthError } from "../../errors";
import { computeBudgetPolicy } from "../budget";
import { INSTRUCTIONS_TOKENS_DEFAULT, TOOLS_TOKENS_DEFAULT } from "../config";
import type { CompactionEngine, StepCompactor } from "../engine";
import type { ToolCompactor } from "../tool-compactor";
import type { CompactionDeps, CompactResult, TurnInput } from "../types";
import { compact } from "./compact";
import { createCompactorState } from "./compactor-state";
import { CALIBRATION_KEY, createSnapshotStore } from "./snapshot-store";
import { createSummarizer } from "./summarizer";
import { createToolShrink } from "./tool-shrink";

export function createEngine(deps: CompactionDeps): CompactionEngine {
  const policy = computeBudgetPolicy(deps);
  const budget = { trigger: policy.trigger, stop: policy.stop };
  // Durable when `snapshotRepo` is injected (composition root) → restore works ACROSS turns:
  // `store.load()` re-reads the repo each turn (like v1 re-reads `compactionRepo`). Absent → the
  // store is in-memory (intra-turn only): correct within a turn, but re-derives from raw each new
  // turn (re-mints summaries/shrinks, cost with no cross-turn payoff). NOT silent: warn so this
  // interim can't reach production/long-horizon unnoticed. The part engine is only reachable by
  // EXPLICIT `compactionEngine:"part"` (the rollout assigner never emits it), so exposure is opt-in.
  if (!deps.snapshotRepo) {
    deps.logger.warn("compaction.v3_no_snapshot_repo", {
      taskId: deps.taskId,
      detail:
        "v3 running in-memory: cross-turn compaction state will NOT persist. Wire a durable SnapshotRepository before production/long-horizon use.",
    });
  }
  const store = createSnapshotStore({ taskId: deps.taskId, repo: deps.snapshotRepo });
  // Prompt overhead (instructions + tools) — subtracted from real `inputTokens` to recover the
  // message-token count the trigger/estimate work in (same values computeBudgetPolicy uses for wEff).
  const overheadTokens =
    (deps.instructionsTokens ?? INSTRUCTIONS_TOKENS_DEFAULT) + (deps.toolsTokens ?? TOOLS_TOKENS_DEFAULT);
  const state = createCompactorState({ overheadTokens });
  const shrink = createToolShrink(deps);
  const advanceSummary = createSummarizer(deps); // FLOOR; derive only invokes it at preflight

  return {
    // PREFLIGHT — off hot path, may shrink (mint) for gist.
    buildTurnInput: async (messages: ZapvolMessage[]): Promise<TurnInput> => {
      const out = await compact({
        source: { kind: "ui", messages: asUIMessages(messages) },
        store,
        state,
        shrink,
        advanceSummary,
        budget,
        preferShrink: true,
        seedCalibration: true, // cross-turn: start from the prior turn's real-usage anchor
      });
      return { modelMessages: out.modelMessages };
    },

    // STEP — hot path, prefers cheap drop; ContextLengthError on exhaustion (error-recovery).
    createStepCompactor: (_toolCompactor: ToolCompactor): StepCompactor => ({
      apply: async (messages: ModelMessage[]): Promise<CompactResult> => {
        const out = await compact({
          source: { kind: "model", messages },
          store,
          state,
          shrink,
          budget,
          preferShrink: false,
        });
        if (out.exhausted) throw new ContextLengthError(out.tokensAfter, budget.trigger, budget.stop);
        return { messages: out.modelMessages };
      },
      // Real prompt tokens from the last step's response → calibrate the offset so the NEXT step's
      // decision anchors on real usage + only the new increment (tool output) is estimated.
      observeUsage: (realInputTokens: number): void => state.observeUsage(realInputTokens),
      // Turn-end: persist the final offset so the NEXT turn's preflight seeds from it (cross-turn).
      persistCalibration: async (): Promise<void> => {
        await store.put(CALIBRATION_KEY, { kind: "calibration", offset: state.calibrationOffset() });
      },
    }),

    finalizeTurn: async (): Promise<void> => {
      // v3 rejects eager turn-end compaction — compaction is synchronous at the next preflight.
    },
    summarize: async (): Promise<void> => {
      // v3 has no background summarize job — the summary is produced inline in preflight.
    },
  };
}
