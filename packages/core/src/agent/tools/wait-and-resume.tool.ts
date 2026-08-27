/**
 * wait_and_resume tool — Case C delayed self-continuation.
 *
 * The agent calls this when it needs to pause for an external condition before
 * continuing the task. Common uses:
 *   - Wait for a CI / build / deploy job (~5-30 min)
 *   - Re-check a polling URL after some delay
 *   - Resume tomorrow when a user is expected to respond
 *
 * Mechanics:
 *   - Tool resolves a one-shot Schedule of kind=continuation pointing at the
 *     current taskId, fires after `delaySeconds`.
 *   - On fire, the existing task is resumed with `prompt` as the new user
 *     message. The agent state is whatever was persisted at end of this turn.
 *   - One-shot by design (`runsRemaining=1`); call again on next wake to keep
 *     waiting. Avoids accidentally creating recurring loops.
 *
 * Disabled (returns {}) if the injected `deps.waitAndResume` closure was
 * not wired (no schedule subsystem on this transport, e.g. extension routes).
 */

import { zodSchema, type ToolSet } from "ai";

import { waitAndResumeInputSchema } from "@aibuddy/common";
import { defineTool } from "@aibuddy/tool";
import type { GroupToolConfig } from "@aibuddy/tool";

const WAIT_AND_RESUME_INSTRUCTIONS = `
wait_and_resume — Pause this task for a delay, then automatically resume.

When to use:
  - You need to wait for an external condition before continuing (CI run, deploy,
    user reply, time-of-day boundary).
  - The wait is at least 1 minute (cron resolution); for tighter loops, just keep
    working in the current step.

Parameters:
  delaySeconds — wait duration in seconds. Min 60 (1 min), max 2,592,000 (30 days).
  prompt — what should you do when you wake up? Be specific. This becomes the
           next user-equivalent message in this very task.

Behavior:
  - One-shot by design. Schedule auto-disables after the single fire. If you
    need to keep polling, call wait_and_resume again from inside the resumed step.
  - The whole conversation history is preserved. Continuation feels like the
    user just sent the new prompt.

Failure modes you should know:
  - The system enforces a 30-day max delay. If you'd want longer, ask the user.
  - Quota/credit must be available at fire time, otherwise the run is skipped.
`.trim();

export const waitAndResumeServerConfig: GroupToolConfig<{
  waitAndResume?: (input: { delaySeconds: number; prompt: string }) => Promise<{ scheduleId: string; willRunAt: Date }>;
}> = {
  name: "wait_and_resume",
  instructions: async (deps) => {
    if (!deps.waitAndResume) return "";
    return WAIT_AND_RESUME_INSTRUCTIONS;
  },
  createTools: async (deps): Promise<ToolSet> => {
    if (!deps.waitAndResume) return {};
    const waitAndResume = deps.waitAndResume;

    return {
      wait_and_resume: defineTool({
        description: [
          "Pause THIS task for a delay, then automatically resume.",
          "Use when you need to wait for CI/deploy/user/time-of-day before continuing.",
          "Returns { scheduled, scheduleId?, willRunAt?, message } — agent stops after this; resumes when fire arrives.",
          "May be guardrail-rejected if you've created too many continuations on this task — the response will say so and you should `complete` the task instead.",
        ].join(" "),
        inputSchema: zodSchema(waitAndResumeInputSchema),
        execute: async (input) => {
          try {
            const result = await waitAndResume(input);
            return {
              scheduled: true as const,
              scheduleId: result.scheduleId,
              willRunAt: result.willRunAt.toISOString(),
              message: `OK. I'll resume this task at ${result.willRunAt.toISOString()} with: ${input.prompt}`,
            };
          } catch (err) {
            // Guardrail violations are expected control-flow signals to the agent, not crashes.
            // Surface as a structured response so the model treats it as instruction:
            // "stop scheduling, complete or fail the task instead".
            const message = err instanceof Error ? err.message : String(err);
            return {
              scheduled: false as const,
              reason: "guardrail" as const,
              message,
            };
          }
        },
      }),
    };
  },
};
