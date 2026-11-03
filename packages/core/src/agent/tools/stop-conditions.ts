import type { StopCondition, ToolSet } from "ai";

import {
  getToolTurnPolicy,
  TOOL_NAME_COMPLETE,
  TOOL_NAME_SUGGEST_ACTIONS,
  TOOL_NAME_WAIT_AND_RESUME,
} from "@aibuddy/common";
import { isPlanComplete } from "@aibuddy/common/tools/plan.tool";

import type { RuntimeContext } from "../context";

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
 * Team-member completion is authoritative at the coordinator boundary, not in
 * the member's local todo/plan. Stop only after `complete` actually returned a
 * successful output; a blocked delivery must go back to the model for repair.
 */
export function stopOnSuccessfulMemberComplete(): StopCondition<ToolSet> {
  return ({ steps }) => {
    const lastStep = steps[steps.length - 1];
    const results = (lastStep?.toolResults ?? []) as Array<{ toolName?: string; output?: unknown }>;
    return results.some((result) => {
      if (result.toolName !== TOOL_NAME_COMPLETE || typeof result.output !== "object" || result.output === null) {
        return false;
      }
      return typeof (result.output as { blocked?: unknown }).blocked !== "string";
    });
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
 * Policies come from `@aibuddy/common`, so backend loop control and client
 * auto-send cannot acquire separate terminal-tool lists. Gating on `toolKeys`
 * (the loadout the tool is built from) is the honest signal — a tool that isn't
 * in `toolKeys` cannot run. Team members explicitly exclude the generic
 * `complete` condition and install `stopOnSuccessfulMemberComplete` instead,
 * because their coordinator result — rather than local plan state — is authoritative.
 */
export function loadoutStopConditions(
  toolKeys: readonly string[],
  options: { includeComplete?: boolean } = {},
): StopCondition<ToolSet>[] {
  const conditions: StopCondition<ToolSet>[] = [];
  for (const toolKey of toolKeys) {
    const policy = getToolTurnPolicy(toolKey);
    if (policy === "stop_on_valid_delivery" && options.includeComplete !== false) {
      conditions.push(stopOnComplete());
    } else if (policy === "stop_on_call") {
      conditions.push(stopOnToolCall(toolKey));
    } else if (policy === "stop_on_successful_result") {
      conditions.push(stopOnWaitAndResume());
    }
  }
  return conditions;
}

/**
 * Stop condition: end the turn once the agent has offered next-step chips via `suggest_actions`.
 *
 * The chips are a decision point handed to the user (they tap one → a fresh user message, or type
 * freely), so the agent should stop right after offering — not ramble or self-advance the flow.
 * Keyed on the tool CALL (the offer itself ends the turn; there's no output to wait on, unlike a
 * blocking HITL). Gated on `toolKeys` so it only binds where the tool is granted (see the doc on
 * `loadoutStopConditions`).
 */
export function stopOnSuggestActions(): StopCondition<ToolSet> {
  return stopOnToolCall(TOOL_NAME_SUGGEST_ACTIONS);
}

/** Shared call-terminal semantics for tools declared in TOOL_TURN_POLICIES. */
export function stopOnToolCall(toolName: string): StopCondition<ToolSet> {
  return ({ steps }) => {
    const lastStep = steps[steps.length - 1];
    return lastStep?.toolCalls?.some((call) => call.toolName === toolName) ?? false;
  };
}
