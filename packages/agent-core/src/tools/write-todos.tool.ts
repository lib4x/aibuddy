import { tool, zodSchema } from "ai";

import type { ServerToolConfig } from "@zapvol/common";
import {
  writeTodosBaseConfig,
  writeTodosInputSchema,
  type TodoCorrection,
  type TodoItem,
  type WriteTodosOutput,
} from "@zapvol/common/tools/write-todos.tool";

import type { ZapvolContext } from "../context";

const WRITE_TODOS_TOOL_PROMPT = `### Planning: \`write_todos\`

Default to planning. Planning provides structure, transparency, and quality control.

Break work into sequential stages with clear goals. Execute one stage at a time. All stages must complete before final
delivery.

Plans must be stage-based and trackable. Only one stage may be \`in_progress\` at any time. Adjust plan dynamically as
understanding deepens.

**CRITICAL: Every call MUST include the COMPLETE todo list** — all items with their current statuses, not just the ones
you are changing. Omitting items causes data loss. The server will auto-restore missing done/in\_progress items and warn
you if corrections are applied.`;

const WRITE_TODOS_TOOL_DESCRIPTION = `Break down tasks into manageable, trackable execution stages.

**Default to using this tool for most tasks.** Only skip for genuinely trivial cases:
- Fact lookups, single mechanical operations, conversational, trivial calculations

**If task requires thought, judgment, strategy, multiple steps, or quality validation → use this tool.**

## Key Rules

**Status Flow:** pending → in_progress → done

- **FULL LIST REQUIRED**: Every call must include ALL todos with current statuses. Never omit completed items.
- Each todo must have a stable \`id\` (e.g., "1", "2") that persists across calls
- Only ONE stage can be \`in_progress\` at any time
- Complete current stage before advancing to next
- Mark first stage as \`in_progress\` immediately when creating the plan
- ONLY mark a stage as \`done\` when FULLY accomplished with visible output
- Task is complete ONLY when ALL stages reach \`done\` status
- Status can only move forward (pending → in_progress → done), never backward`;

/**
 * Merge incoming todos with previous state.
 *
 * Rules:
 * - done/in_progress items missing from incoming → auto-restored (cannot be silently dropped)
 * - pending items missing from incoming → allowed (model may simplify plan)
 * - done → non-done status change → blocked (completed work cannot regress)
 * - New ids → appended
 */
function mergeTodos(
  previous: TodoItem[] | undefined,
  incoming: TodoItem[],
): { merged: TodoItem[]; corrections: TodoCorrection[] } {
  if (!previous || previous.length === 0) {
    return { merged: incoming, corrections: [] };
  }

  const corrections: TodoCorrection[] = [];
  const incomingById = new Map(incoming.map((t) => [t.id, t]));
  const merged: TodoItem[] = [];

  // Process previous items: update or restore
  for (const prev of previous) {
    const inc = incomingById.get(prev.id);
    if (inc) {
      // Block done → non-done regression
      if (prev.status === "done" && inc.status !== "done") {
        merged.push(prev);
        corrections.push({ todoId: prev.id, content: prev.content, type: "status_rollback_blocked" });
      } else {
        merged.push(inc);
      }
      incomingById.delete(prev.id);
    } else {
      // Missing from incoming
      if (prev.status === "done") {
        merged.push(prev);
        corrections.push({ todoId: prev.id, content: prev.content, type: "restored_done" });
      } else if (prev.status === "in_progress") {
        merged.push(prev);
        corrections.push({ todoId: prev.id, content: prev.content, type: "restored_in_progress" });
      }
      // pending items: allow removal (plan simplification)
    }
  }

  // Append new items
  for (const [, item] of incomingById) {
    merged.push(item);
  }

  return { merged, corrections };
}

export const writeTodosServerConfig: ServerToolConfig<typeof writeTodosInputSchema, WriteTodosOutput> = {
  ...writeTodosBaseConfig,
  prompt: async () => WRITE_TODOS_TOOL_PROMPT,
  createTools: async () => ({
    [writeTodosBaseConfig.name]: tool({
      description: WRITE_TODOS_TOOL_DESCRIPTION,
      inputSchema: zodSchema(writeTodosInputSchema),
      execute: async ({ todos }, { experimental_context }): Promise<WriteTodosOutput> => {
        const context = experimental_context as ZapvolContext | undefined;

        if (!todos || !Array.isArray(todos)) {
          throw new Error("Invalid input: todos must be an array.");
        }

        // Merge with previous state to prevent data loss from partial model updates
        const previous = (context as Record<string, unknown> | undefined)?.todos as TodoItem[] | undefined;
        const { merged, corrections } = mergeTodos(previous, todos);

        // Update context with merged (authoritative) todos
        if (context) {
          (context as { todos?: unknown }).todos = merged;
        }

        const total = merged.length;
        const completed = merged.filter((t) => t.status === "done").length;
        const current = merged.find((t) => t.status === "in_progress")?.content;
        const next = merged.find((t) => t.status === "pending")?.content;

        let reminder: string;
        if (total === 0) {
          reminder = "Define your plan now. Add specific steps as todo items.";
        } else if (completed === total) {
          reminder = "All todos are done. Use the 'complete' tool now to deliver the final response.";
        } else if (!current && next) {
          reminder = `Halted. Mark "${next}" as "in_progress" now to proceed.`;
        } else if (current) {
          reminder = `EXECUTE NOW: Proceed with "${current}". Use appropriate tools to finish.`;
        } else {
          reminder = "Update todo statuses. Only ONE task should be 'in_progress'.";
        }

        if (corrections.length > 0) {
          const details = corrections.map((c) => `- "${c.content}" (${c.type.replaceAll("_", " ")})`).join("\n");
          reminder += `\n⚠ Auto-corrections applied:\n${details}\nAlways include ALL todos in future calls.`;
        }

        return {
          completed,
          total,
          reminder,
          todos: merged,
          ...(corrections.length > 0 && { corrections }),
        };
      },
    }),
  }),
};
