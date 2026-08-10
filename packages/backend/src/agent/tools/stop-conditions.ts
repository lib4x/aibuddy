import type { StopCondition, ToolSet } from "ai";

import { TOOL_NAME_WAIT_AND_RESUME } from "@aibuddy/common";
import { isPlanComplete } from "@aibuddy/common/tools/plan.tool";

import type { RuntimeContext } from "../context";

const TOOL_NAME_COMPLETE = "complete";

/**
 * Stop condition: stop agent loop when `complete` tool is called.
 *
 * - Checks if last step has a `complete` tool call
 * - Whichever planning system is in use blocks stop until it's finished:
 *   classic `write_todos` (all todos done) or metronome `plan/advance` (pointer at end)
 */
export function stopOnComplete(): StopCondition<ToolSet> {
  return ({ steps }) => {
    const lastStep = steps[steps.length - 1];
    const hasComplete = lastStep?.toolCalls?.some((call) => call.toolName === TOOL_NAME_COMPLETE) ?? false;
    if (!hasComplete) return false;

    const ctx = lastStep.runtimeContext as RuntimeContext;
    const todosIncomplete = ctx.todos?.some((t) => t.status !== "done") ?? false;
    const planIncomplete = !isPlanComplete(ctx.plan);
    return !(todosIncomplete || planIncomplete);
  };
}

/**
 * Stop condition: end the turn once `wait_and_resume` has scheduled a continuation.
 *
 * Keyed on the tool RESULT (`output.scheduled === true`), NOT the call — a
 * guardrail-rejected attempt returns `{ scheduled: false }` and the model is told
 * to `complete` / fail the task instead, so that path must keep running.
 *
 * Without this stop the loop feeds the "I'll resume at ..." result back to the
 * model and keeps stepping: the agent does the pending work in-turn AND the fired
 * continuation later repeats it (double execution). The scheduled continuation is
 * the sole intended resume path, so a successful schedule must end the turn.
 */
export function stopOnWaitAndResume(): StopCondition<ToolSet> {
  return ({ steps }) => {
    const lastStep = steps[steps.length - 1];
    const results = (lastStep?.toolResults ?? []) as Array<{ toolName?: string; output?: unknown }>;
    return results.some(
      (r) =>
        r.toolName === TOOL_NAME_WAIT_AND_RESUME &&
        typeof r.output === "object" &&
        r.output !== null &&
        (r.output as { scheduled?: unknown }).scheduled === true,
    );
  };
}

/**
 * Stop conditions implied by a tool loadout — keeps "tool present ⟺ its stop
 * condition present" self-maintaining at every stop-condition build site (main
 * agent / subagents / team members). Callers spread the result into their own
 * base conditions (`stopOnComplete`, `isStepCount`).
 *
 * Currently only `wait_and_resume` needs this binding: without it, adding the
 * tool to a loadout (e.g. a future subagent) would silently drop the stop that
 * prevents in-turn double-execution, and the fix would live in a different file
 * than the loadout change. Gating on `toolKeys` (the loadout the tool is built
 * from) is the honest signal — a tool that isn't in `toolKeys` can't be built,
 * so an over-inclusion (key present but runtime dep absent) is harmless: the
 * condition just never fires.
 */
export function loadoutStopConditions(toolKeys: readonly string[]): StopCondition<ToolSet>[] {
  const conditions: StopCondition<ToolSet>[] = [];
  if (toolKeys.includes(TOOL_NAME_WAIT_AND_RESUME)) conditions.push(stopOnWaitAndResume());
  return conditions;
}
