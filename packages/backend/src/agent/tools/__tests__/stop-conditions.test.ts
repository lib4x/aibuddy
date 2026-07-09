import type { StopCondition, ToolSet } from "ai";
import { describe, expect, it } from "vitest";

import { loadoutStopConditions, stopOnWaitAndResume } from "../stop-conditions";

/** Build the minimal `{ steps }` arg a StopCondition reads — one step with the given tool results. */
function callWith(
  cond: StopCondition<ToolSet>,
  toolResults: Array<{ toolName?: string; output?: unknown }>,
): boolean | PromiseLike<boolean> {
  return cond({ steps: [{ toolResults }] } as never);
}

describe("stopOnWaitAndResume", () => {
  const cond = stopOnWaitAndResume();

  it("stops when wait_and_resume scheduled a continuation", () => {
    expect(
      callWith(cond, [{ toolName: "wait_and_resume", output: { scheduled: true, scheduleId: "s1" } }]),
    ).toBe(true);
  });

  it("does NOT stop on a guardrail-rejected attempt (scheduled: false)", () => {
    // The model is told to complete/fail instead — the loop must keep running.
    expect(
      callWith(cond, [{ toolName: "wait_and_resume", output: { scheduled: false, reason: "guardrail" } }]),
    ).toBe(false);
  });

  it("does NOT stop when the step has no wait_and_resume result", () => {
    expect(callWith(cond, [{ toolName: "read_file", output: { content: "x" } }])).toBe(false);
    expect(callWith(cond, [])).toBe(false);
  });

  it("tolerates malformed / missing output", () => {
    expect(callWith(cond, [{ toolName: "wait_and_resume", output: null }])).toBe(false);
    expect(callWith(cond, [{ toolName: "wait_and_resume" }])).toBe(false);
  });
});

describe("loadoutStopConditions", () => {
  it("includes the wait_and_resume stop only when the tool is in the loadout", () => {
    // In loadout → one condition that fires on a scheduled continuation.
    const withTool = loadoutStopConditions(["complete", "wait_and_resume", "read_file"]);
    expect(withTool).toHaveLength(1);
    expect(callWith(withTool[0], [{ toolName: "wait_and_resume", output: { scheduled: true } }])).toBe(true);
  });

  it("returns nothing when wait_and_resume is absent from the loadout", () => {
    expect(loadoutStopConditions(["complete", "read_file"])).toHaveLength(0);
    expect(loadoutStopConditions([])).toHaveLength(0);
  });
});
