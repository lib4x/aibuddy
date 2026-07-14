/**
 * Metronome planning tools — shared definition.
 *
 * One config key (`planning`) exposes TWO tool names, split along the axis of
 * "what is mutable":
 *   - `plan`    — declare / re-declare the FUTURE stages (each with a single deliverable).
 *   - `advance` — the metronome tick: close the current stage with evidence, move the pointer.
 *
 * The server holds the authoritative pointer. Done stages are immutable and never
 * re-sent by the model. Illegal states (batch-done, rollback, skip, mutate-done) are
 * unrepresentable by construction — there is no status field for the model to write.
 *
 * This is the alternative to the classic `write_todos` tool; a task uses exactly one of
 * them (selected per task, see planningMode). Kept in a separate file so `write_todos`
 * stays fully intact.
 *
 * Output shape is deliberately state-only: every plan/advance call returns the full
 * authoritative `PlanState` (the latest snapshot), never per-call/delta process data —
 * derived fields (progress, completedStageId) are computed from `pointer` on read, and
 * per-call model feedback (accept / refuse / next step) rides the `message` reminder.
 */

import { z } from "zod";

import { TOOL_NAME_ADVANCE, TOOL_NAME_PLAN } from "../ai/constants";
import type { BaseToolConfig } from "../types/tool";

// ── Model-facing input schemas ──────────────────────────────────

/**
 * A single planned stage as declared by the model. No status field — status is
 * derived from the server-held pointer. `deliverable` is required: a stage that
 * cannot name a single verifiable output is a stage that should be split.
 */
export const planStageSchema = z.object({
  id: z.string().min(1).describe("Stable identifier, unique within the plan (e.g. '1', '2')"),
  content: z.string().min(1).describe("What this stage does — a clear, single goal"),
  deliverable: z.string().min(1).describe("The one verifiable output this stage will produce"),
});

export const planInputSchema = z.object({
  stages: z
    .array(planStageSchema)
    .min(1)
    .describe("Full ordered list of execution stages. Re-calling keeps completed stages and replaces the rest."),
});

export const advanceInputSchema = z.object({
  evidence: z
    .string()
    .min(1)
    .describe(
      "What the current stage produced or verified — the receipt that its deliverable is met. " +
        "Required: you cannot advance without stating the concrete outcome.",
    ),
});

export type PlanStage = z.infer<typeof planStageSchema>;
export type PlanInput = z.infer<typeof planInputSchema>;
export type AdvanceInput = z.infer<typeof advanceInputSchema>;

// ── Server-authoritative projection ─────────────────────────────

export type StageStatus = "pending" | "in_progress" | "done";

/** A stage projected with its runtime status + completion evidence (done stages only). */
export interface PlanStageState extends PlanStage {
  status: StageStatus;
  /** Set on done stages — the evidence supplied at `advance` time. */
  evidence?: string;
}

/**
 * Server-held plan projection, carried on RuntimeContext and returned to the client.
 * `pointer` is the index of the current in_progress stage; it equals `stages.length`
 * once every stage is done. Stages before the pointer are done, at the pointer is
 * in_progress, after it are pending.
 */
export interface PlanState {
  stages: PlanStageState[];
  pointer: number;
  /**
   * Internal watermark for the "no empty tick" guard — the work-tool-call count
   * (see RuntimeContext.planWorkTick) observed at the last accepted `advance`.
   * Not consumed by the client; safe to ignore in rendering.
   */
  workAtLastAdvance?: number;
  /**
   * Internal: the pointer position at which the no-empty-tick guard last refused,
   * so the guard nudges once per stage then yields. Not consumed by the client.
   */
  lastRefusedPointer?: number;
}

/**
 * Output of BOTH `plan` and `advance` — pure authoritative state, always latest.
 * `plan` is the only field: the persisted state the client renders from (and a
 * compaction-resilient state anchor for the model). No model-facing text lives here —
 * ALL of it goes through the per-step reminder channel instead (outside the cache prefix,
 * never accumulating in history):
 *   - the standing "work on stage X" directive → derived from the live plan in prepareStep;
 *   - per-call events (advance refused / no active stage) → a one-shot `once:` reminder the
 *     tool sets via `ctx.setReminder`.
 * This keeps state (persisted, for the UI) and guidance (ephemeral, for the model) in
 * separate channels with the right lifetimes.
 */
export interface PlanToolOutput {
  plan: PlanState;
}

// ── Pure helpers (shared) ───────────────────────────────────────

/** True when the plan has no more work — pointer at (or past) the end, or no plan at all. */
export function isPlanComplete(plan: PlanState | undefined): boolean {
  return !plan || plan.pointer >= plan.stages.length;
}

/** The stage the plan is currently on, or undefined when complete / empty. */
export function currentStage(plan: PlanState | undefined): PlanStageState | undefined {
  if (!plan || plan.pointer >= plan.stages.length) return undefined;
  return plan.stages[plan.pointer];
}

// ── Base configs (one per tool name) ────────────────────────────

export const planBaseConfig: BaseToolConfig<typeof planInputSchema> = {
  name: TOOL_NAME_PLAN,
  inputSchema: planInputSchema,
};

export const advanceBaseConfig: BaseToolConfig<typeof advanceInputSchema> = {
  name: TOOL_NAME_ADVANCE,
  inputSchema: advanceInputSchema,
};
