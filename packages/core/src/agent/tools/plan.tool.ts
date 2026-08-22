import { zodSchema } from "ai";

import { TOOL_NAME_PLANNING } from "@aibuddy/common/ai/constants";
import {
  advanceBaseConfig,
  advanceInputSchema,
  planBaseConfig,
  planInputSchema,
  type PlanStage,
  type PlanStageState,
  type PlanState,
  type PlanToolOutput,
} from "@aibuddy/common/tools/plan.tool";

import { defineTool } from "@aibuddy/tool";
import type { ServerToolConfig, ToolBuildDeps } from "@aibuddy/tool";

const PLANNING_INSTRUCTIONS = `### Planning: \`plan\` + \`advance\`

Planning is a **metronome**, not a scratchpad. Plan first, then execute: whenever a task spans more than
one distinct stage — or the user hands you several tasks — declare the stages up front with \`plan\`, then
tick through them one at a time with \`advance\`. Default to planning for any non-trivial task; skip it only
for a single self-contained action or a conversational reply.

- **The server holds the pointer.** You cannot skip, batch, reorder, or rewrite completed stages — one
  \`advance\` closes exactly one stage and opens the next, so N stages take N advances. This is deliberate.
- **The first stage is already active** after \`plan\` — start working on it immediately; \`advance\` only
  *closes* a finished stage, it never *starts* one.
- **One verifiable deliverable per stage** — a file, a tool result, or a written answer. If a stage can't
  name one concrete output, split it ("research and write the report" is two stages).
- **Stages are execution only.** Never add "deliver to the user" as a stage; delivery happens after the
  final \`advance\`, not before.
- **Advance only after real work.** Tick forward only once the current stage's deliverable is actually
  produced and verified — never advance an empty stage.
- **Mark the stages where judgment is not yours.** Set \`gate: true\` on a stage whose deliverable the human
  must sign off (a plan to dispatch, a commitment outside the brief, a conflict between members). Produce the
  deliverable, call \`gate\`, then \`advance\` — never advance past a gate on your own initiative.`;

const PLAN_DESCRIPTION = `Declare the execution plan: an ordered list of stages, each with a single verifiable \`deliverable\` (a file, a tool result, or a written answer). If a stage can't name one concrete output, split it; never add "deliver to the user" as a stage. Use whenever a task spans more than one distinct stage; skip a single self-contained action or a conversational reply.

Call once at the start of a multi-stage task — the first stage becomes active immediately. To re-plan, call again: completed stages are kept and frozen, everything not yet done is replaced, and genuinely new stages take fresh ids.`;

const ADVANCE_DESCRIPTION = `Advance the plan by one stage: mark the current stage \`done\` and open the next. Call only after the current stage's work is finished and its deliverable produced (a file, a tool result, or a written answer).

\`evidence\` is required — state concretely what this stage produced or verified. One call advances exactly one stage; you cannot batch or skip. Once the final stage is closed the plan is complete — deliver your final output (or call \`complete\` for file deliverables) after that last advance.`;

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
    return { stages: withStatus(incoming, 0), pointer: 0 };
  }
  const done = prev.stages.slice(0, prev.pointer); // immutable, carry evidence
  const doneIds = new Set(done.map((s) => s.id));
  const tail = incoming.filter((s) => !doneIds.has(s.id));
  const pointer = done.length;
  const tailStates: PlanStageState[] = tail.map((s, i) => ({
    ...s,
    status: i === 0 ? "in_progress" : "pending",
  }));
  return { stages: [...done, ...tailStates], pointer };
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
 * The standing "which stage to work on now" directive, as plain text (UNWRAPPED — the reminder
 * layer wraps it). plan / advance set it as the keyed `"plan"` reminder from their own `execute`
 * (via `ctx.setReminder`); the reminder persists across every step of the turn until the next
 * plan/advance call updates it, so it stays single + current and never accumulates in history.
 * It is NOT returned in the tool output.
 */
function buildStageDirective(plan: PlanState): string {
  const total = plan.stages.length;
  const done = plan.pointer;
  if (done >= total) {
    return total === 0
      ? "No stages defined. Call plan with at least one stage."
      : "All stages complete. Deliver the final output to the user now.";
  }
  const current = plan.stages[plan.pointer];
  const next = plan.stages[plan.pointer + 1];
  // A gated stage closes on the human, not on the agent: produce the deliverable,
  // open a `gate`, and only `advance` once it returns.
  const closing = current.gate
    ? "then call `gate` for the human decision, and only advance after it returns."
    : "then call advance with evidence.";
  return [
    `[Stage ${done + 1}/${total}] Work on "${current.content}" until its deliverable`,
    `(${current.deliverable}) is produced and verified, ${closing}`,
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
        // No `message`: the standing "work on stage X" directive rides the keyed `"plan"` reminder
        // set here — it persists across steps until advance updates it, not baked into this output.
        ctx.setReminder("plan", buildStageDirective(merged));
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

        // ── Tick forward ──
        // The metronome's integrity (one advance = one stage, no skip/batch/reorder) is enforced
        // by this pointer machine; "did real work happen" is carried by the required `evidence`
        // field, not a separate work-step counter.
        const current = plan.stages[plan.pointer];
        current.status = "done";
        current.evidence = evidence;
        plan.pointer += 1;
        const next = plan.stages[plan.pointer];
        if (next) {
          next.status = "in_progress";
          // Refresh the standing directive to the newly-opened stage.
          ctx.setReminder("plan", buildStageDirective(plan));
        } else {
          // Last stage closed → plan complete. Drop the directive; delivery guidance comes from
          // the tool output + base prompt (matches the old prepareStep clear-on-complete).
          ctx.clearReminder("plan");
        }

        // Accepted: no `message` — the next-stage directive rides the keyed reminder set above.
        return { plan: snapshotPlan(plan) };
      },
    }),
  }),
};
