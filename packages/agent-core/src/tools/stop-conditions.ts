import type { StopCondition, ToolSet } from "ai";

const TOOL_NAME_COMPLETE = "complete";

/**
 * Stop condition: stop agent loop when `complete` tool is called.
 *
 * Mirrors myna's stopOnComplete():
 * - Checks if last step has a `complete` tool call
 * - If so, stops the agent loop
 */
export function stopOnComplete(): StopCondition<ToolSet> {
  return ({ steps }) => {
    const lastStep = steps[steps.length - 1];
    return lastStep?.toolCalls?.some((call) => call.toolName === TOOL_NAME_COMPLETE) ?? false;
  };
}
