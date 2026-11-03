import type { StopCondition, ToolSet } from "ai";
import { describe, expect, it } from "vitest";

import { getToolTurnPolicy, shouldSendAutomatically, TOOL_TURN_POLICIES } from "@aibuddy/common";

import {
  loadoutStopConditions,
  stopOnSuccessfulMemberComplete,
  stopOnSuggestActions,
  stopOnWaitAndResume,
} from "../stop-conditions";

/** Build the minimal `{ steps }` arg a StopCondition reads — one step with the given tool results. */
function callWith(
  cond: StopCondition<ToolSet>,
  toolResults: Array<{ toolName?: string; output?: unknown }>,
): boolean | PromiseLike<boolean> {
  return cond({ steps: [{ toolResults }] } as never);
}

function callWithToolCalls(
  condition: ReturnType<typeof stopOnSuggestActions>,
  toolNames: string[],
): boolean | PromiseLike<boolean> {
  return condition({
    steps: [
      {
        toolCalls: toolNames.map((toolName) => ({ toolName })),
      },
    ],
  } as never);
}

describe("stopOnWaitAndResume", () => {
  const cond = stopOnWaitAndResume();

  it("stops when wait_and_resume scheduled a continuation", () => {
    expect(callWith(cond, [{ toolName: "wait_and_resume", output: { scheduled: true, scheduleId: "s1" } }])).toBe(true);
  });

  it("does NOT stop on a guardrail-rejected attempt (scheduled: false)", () => {
    // The model is told to complete/fail instead — the loop must keep running.
    expect(callWith(cond, [{ toolName: "wait_and_resume", output: { scheduled: false, reason: "guardrail" } }])).toBe(
      false,
    );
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

describe("stopOnSuggestActions", () => {
  const condition = stopOnSuggestActions();

  it("does not stop after interview_finish because suggested actions must follow", () => {
    expect(callWithToolCalls(condition, ["interview_finish"])).toBe(false);
  });

  it("stops after suggest_actions", () => {
    expect(callWithToolCalls(condition, ["suggest_actions"])).toBe(true);
  });
});

describe("stopOnSuccessfulMemberComplete", () => {
  const condition = stopOnSuccessfulMemberComplete();

  it("stops after a successful member delivery", () => {
    expect(callWith(condition, [{ toolName: "complete", output: { taskId: "task-1" } }])).toBe(true);
  });

  it("keeps running when member delivery is blocked", () => {
    expect(
      callWith(condition, [{ toolName: "complete", output: { taskId: "task-1", blocked: "delivery rejected" } }]),
    ).toBe(false);
  });

  it("does not stop on a failed or unrelated tool result", () => {
    expect(callWith(condition, [{ toolName: "complete" }])).toBe(false);
    expect(callWith(condition, [{ toolName: "read_file", output: {} }])).toBe(false);
  });
});

describe("loadoutStopConditions", () => {
  it("derives backend stops from the shared policies in the loadout", () => {
    const withTool = loadoutStopConditions(["complete", "wait_and_resume", "read_file"]);
    expect(withTool).toHaveLength(2);
    expect(callWith(withTool[1], [{ toolName: "wait_and_resume", output: { scheduled: true } }])).toBe(true);
  });

  it("allows team-member runs to keep complete non-terminal explicitly", () => {
    expect(loadoutStopConditions(["complete", "suggest_actions"], { includeComplete: false })).toHaveLength(1);
  });

  it("returns nothing when no policy-bearing tool is in the loadout", () => {
    expect(loadoutStopConditions(["read_file"])).toHaveLength(0);
    expect(loadoutStopConditions([])).toHaveLength(0);
  });
});

describe("shared tool turn policies", () => {
  it("declares every supported terminal behavior in common", () => {
    expect(TOOL_TURN_POLICIES).toEqual({
      complete: "stop_on_valid_delivery",
      report_security_violation: "stop_on_call",
      suggest_actions: "stop_on_call",
      wait_and_resume: "stop_on_successful_result",
    });
    expect(getToolTurnPolicy("read_file")).toBeUndefined();
  });

  it.each(["complete", "suggest_actions", "wait_and_resume", "report_security_violation"])(
    "prevents client auto-send after %s ends a response",
    (toolName) => {
      expect(
        shouldSendAutomatically([
          {
            id: "assistant-1",
            role: "assistant",
            parts: [
              { type: "step-start" },
              {
                type: `tool-${toolName}`,
                toolCallId: "call-1",
                state: "output-available",
                input: {},
                output: {},
              },
            ],
          },
        ] as never),
      ).toBe(false);
    },
  );

  it("prevents auto-send when a terminal tool is not the last parallel tool part", () => {
    expect(
      shouldSendAutomatically([
        {
          id: "assistant-1",
          role: "assistant",
          parts: [
            { type: "step-start" },
            {
              type: "tool-suggest_actions",
              toolCallId: "call-1",
              state: "output-available",
              input: {},
              output: {},
            },
            {
              type: "tool-read_file",
              toolCallId: "call-2",
              state: "output-available",
              input: {},
              output: {},
            },
          ],
        },
      ] as never),
    ).toBe(false);
  });
});
