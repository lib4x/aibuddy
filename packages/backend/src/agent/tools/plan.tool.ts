import { zodSchema } from "ai";

import { TOOL_NAME_PLANNING } from "@zapvol/common/ai/constants";
import {
  advanceBaseConfig,
  advanceInputSchema,
  planBaseConfig,
  planInputSchema,
  type PlanStage,
  type PlanStageState,
  type PlanState,
  type PlanToolOutput,
} from "@zapvol/common/tools/plan.tool";

import { defineTool } from "./define-tool";
import type { ServerToolConfig, ToolBuildDeps } from "./types";

const PLANNING_INSTRUCTIONS = `### Planning: \`plan\` + \`advance\`

Planning is a **metronome**, not a scratchpad. You declare the stages once, then tick through them
one at a time. After \`plan\`, the first stage is **already active** — start working on it immediately;
\`advance\` only *closes* a finished stage and opens the next, it never *starts* one (so N stages take N
advances). The server holds the pointer — you cannot skip, batch, reorder, or rewrite completed stages.

#### \`plan\` — declare the stages

- Call once at the start of a multi-stage task. Each stage needs a **single, verifiable \`deliverable\`** —
  a file, a tool result, or a written answer. If a stage can't name one concrete output, split it.
  "Research and write the report" is two stages.
- Stages are **execution only** — never add "deliver to user" as a stage; delivery happens after the last stage.
- **Re-planning**: call \`plan\` again. Completed stages are kept and frozen; everything not yet done is replaced.
  Use fresh ids for new stages.

#### \`advance\` — tick forward

- Call \`advance\` **only after** the current stage's real work is finished and its deliverable produced.
- \`evidence\` is required: state concretely what this stage produced or verified. You cannot advance
  without it, and you cannot advance twice in a row without doing work in between.
- One \`advance\` closes exactly one stage and opens the next. There is no way to close several at once —
  that is deliberate. Do the work, then tick.

#### Closing

When the last stage is done the plan is complete. Deliver your final output (or call \`complete\` for
file deliverables) **after** the final \`advance\`, not before.`;

const PLAN_DESCRIPTION = `Declare the execution plan: an ordered list of stages, each with a single verifiable deliverable.

Call once when a task needs multiple verifiable steps. Skip it for simple one-step tasks (fact lookups,
single operations, conversational replies).

Re-call to re-plan: completed stages are kept and frozen, everything else is replaced. Use new ids for new stages.

Each stage must name ONE deliverable (a file, a tool result, or a written answer) — if you can't, split the stage.
Do not include "deliver to the user" as a stage.`;

const ADVANCE_DESCRIPTION = `Advance the plan by one stage: mark the current stage done (with evidence) and open the next.

Call ONLY after the current stage's work is finished and its deliverable produced — the deliverable can be a
file, a tool result, or a written answer. \`evidence\` is required — state concretely what was produced or
verified. One call advances exactly one stage; you cannot batch, skip, or advance without having done work
since the last advance. If an advance is refused because nothing was produced since the last stage, do the
stage's work first, then call advance again.`;

// ── Pointer state machine ───────────────────────────────────────

/** Project a stage list + pointer into PlanStageState[] (status derived from pointer). */
function withStatus(stages: PlanStage[], pointer: number): PlanStageState[] {
  return stages.map((s, i) => ({
    ...s,
    status: i < pointer ? "done" : i === pointer ? "in_progress" : "pending",
  }));
}

/**
 * Merge an incoming plan declaration with the previous state (the ratchet):
 * completed stages [0, pointer) are kept verbatim (frozen, with evidence); the
 * remaining tail is rebuilt from the incoming stages, dropping any that reuse a
 * completed id. The pointer stays at the number of completed stages.
 */
function mergePlan(prev: PlanState | undefined, incoming: PlanStage[]): PlanState {
  if (!prev) {
    return { stages: withStatus(incoming, 0), pointer: 0, workAtLastAdvance: 0 };
  }
  const done = prev.stages.slice(0, prev.pointer); // immutable, carry evidence
  const doneIds = new Set(done.map((s) => s.id));
  const tail = incoming.filter((s) => !doneIds.has(s.id));
  const pointer = done.length;
  const tailStates: PlanStageState[] = tail.map((s, i) => ({
    ...s,
    status: i === 0 ? "in_progress" : "pending",
  }));
  return {
    stages: [...done, ...tailStates],
    pointer,
    workAtLastAdvance: prev.workAtLastAdvance ?? 0,
    lastRefusedPointer: prev.lastRefusedPointer,
  };
}

/**
 * Deep-copy the plan for the tool OUTPUT. `ctx.plan` is a single live object that
 * `advance` mutates in place across calls; the AI SDK persists `output` by reference,
 * so returning the live object makes EVERY plan/advance snapshot collapse to the final
 * state (all showing the last pointer). The client relies on each call's output.plan
 * being the state AT THAT CALL to attribute work to stages — so freeze a copy here.
 */
function snapshotPlan(plan: PlanState): PlanState {
  return { ...plan, stages: plan.stages.map((s) => ({ ...s })) };
}

/**
 * The standing "which stage to work on now" directive, as plain text (UNWRAPPED —
 * the caller wraps it). prepareStep sets it as a per-step reminder derived from the live
 * plan each step, so it stays single + current and never accumulates in history; it is NOT
 * returned in the tool output. Exported for that caller.
 */
export function buildStageDirective(plan: PlanState): string {
  const total = plan.stages.length;
  const done = plan.pointer;
  if (done >= total) {
    return total === 0
      ? "No stages defined. Call plan with at least one stage."
      : "All stages complete. Deliver the final output to the user now.";
  }
  const current = plan.stages[plan.pointer];
  const next = plan.stages[plan.pointer + 1];
  return [
    `[Stage ${done + 1}/${total}] Work on "${current.content}" until its deliverable`,
    `(${current.deliverable}) is produced and verified, then call advance with evidence.`,
    next ? `Next: "${next.content}".` : "This is the final stage.",
  ].join(" ");
}

// ── Tool group ──────────────────────────────────────────────────

export const planServerConfig: ServerToolConfig = {
  name: TOOL_NAME_PLANNING,
  instructions: async () => PLANNING_INSTRUCTIONS,
  createTools: async (_deps: ToolBuildDeps) => ({
    [planBaseConfig.name]: defineTool({
      description: PLAN_DESCRIPTION,
      inputSchema: zodSchema(planInputSchema),
      execute: async ({ stages }, { context }): Promise<PlanToolOutput> => {
        const ctx = context;
        if (!stages || !Array.isArray(stages) || stages.length === 0) {
          throw new Error("Invalid input: plan requires a non-empty stages array.");
        }
        const merged = mergePlan(ctx.plan, stages);
        ctx.plan = merged;
        // No `message`: the standing "work on stage X" directive is injected per-step from the
        // live plan by prepareStep (buildStageDirective), not baked into this persisted output.
        return { plan: snapshotPlan(merged) };
      },
    }),
    [advanceBaseConfig.name]: defineTool({
      description: ADVANCE_DESCRIPTION,
      inputSchema: zodSchema(advanceInputSchema),
      execute: async ({ evidence }, { context }): Promise<PlanToolOutput> => {
        const ctx = context;
        const plan = ctx.plan;

        if (!plan || plan.pointer >= plan.stages.length) {
          const empty: PlanState = plan ?? { stages: [], pointer: 0 };
          // Per-call event → one-shot reminder (not persisted in output). `once:` = injected next
          // step, then auto-cleared by prepareStep.
          ctx.setReminder(
            "once:plan",
            "You called advance but there is no active stage — the plan is already complete (or not yet declared). Do not call advance again.",
          );
          return { plan: snapshotPlan(empty) };
        }

        // ── No-empty-tick guard ──
        // Work must have happened since the last advance (planWorkTick is the running
        // count of non-plan/non-advance tool calls, stamped by prepareStep). We nudge
        // once per stage, then yield: if the model insists on the same pointer, trust
        // its completion claim (executor-trust, consistent with stopOnComplete).
        const workTick = ctx.planWorkTick ?? 0;
        const watermark = plan.workAtLastAdvance ?? 0;
        const alreadyNudged = plan.lastRefusedPointer === plan.pointer;
        if (workTick <= watermark && !alreadyNudged) {
          plan.lastRefusedPointer = plan.pointer;
          // Per-call event → one-shot reminder (not persisted in output).
          ctx.setReminder(
            "once:plan",
            [
              "Advance refused: nothing was produced since the last stage.",
              `Do this stage's work — produce its deliverable (${plan.stages[plan.pointer].deliverable}),`,
              "whether that's a file, a tool result, or a written answer — before advancing.",
            ].join(" "),
          );
          return { plan: snapshotPlan(plan) };
        }

        // ── Accept the tick ──
        const current = plan.stages[plan.pointer];
        current.status = "done";
        current.evidence = evidence;
        plan.pointer += 1;
        plan.workAtLastAdvance = workTick;
        plan.lastRefusedPointer = undefined;
        const next = plan.stages[plan.pointer];
        if (next) next.status = "in_progress";

        // Accepted: no `message` — the next-stage directive comes from the per-step reminder.
        return { plan: snapshotPlan(plan) };
      },
    }),
  }),
};
