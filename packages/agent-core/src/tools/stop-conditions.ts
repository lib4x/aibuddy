import type { StopCondition, ToolSet } from "ai";

const TOOL_NAME_COMPLETE = "complete";

/**
 * Stop condition: stop agent loop when `complete` tool is called.
 *
 * Mirrors myna's stopOnComplete():
 * - Checks if last step has a `complete` tool call
 * - If todos exist (from write_todos), blocks stop until all are done
 */
export function stopOnComplete(): StopCondition<ToolSet> {
  return ({ steps }) => {
    const lastStep = steps[steps.length - 1];
    const hasComplete = lastStep?.toolCalls?.some((call) => call.toolName === TOOL_NAME_COMPLETE) ?? false;
    if (!hasComplete) return false;

    // If write_todos was used, block completion until all todos are done
    const ctx = lastStep.experimental_context as Record<string, unknown> | undefined;
    const todos = ctx?.todos as Array<{ status: string }> | undefined;
    if (todos && todos.some((t) => t.status !== "done")) {
      return false;
    }

    return true;
  };
}
