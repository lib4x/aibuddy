import { tool, zodSchema } from "ai";

import type { ServerToolConfig } from "@zapvol/common";
import {
  writeTodosBaseConfig,
  writeTodosInputSchema,
  type WriteTodosOutput,
} from "@zapvol/common/tools/write-todos.tool";

import type { ZapvolContext } from "../context";

const WRITE_TODOS_TOOL_PROMPT = `### Planning: \`write_todos\`

Default to planning. Planning provides structure, transparency, and quality control.

Break work into sequential stages with clear goals. Execute one stage at a time. All stages must complete before final
delivery.

Plans must be stage-based and trackable. Only one stage may be \`in_progress\` at any time. Adjust plan dynamically as
understanding deepens.`;

const WRITE_TODOS_TOOL_DESCRIPTION = `Break down tasks into manageable, trackable execution stages.

**Default to using this tool for most tasks.** Only skip for genuinely trivial cases:
- Fact lookups, single mechanical operations, conversational, trivial calculations

**If task requires thought, judgment, strategy, multiple steps, or quality validation → use this tool.**

## Key Rules

**Status Flow:** pending → in_progress → done

- Only ONE stage can be \`in_progress\` at any time
- Complete current stage before advancing to next
- Mark first stage as \`in_progress\` immediately when creating the plan
- ONLY mark a stage as \`done\` when FULLY accomplished with visible output
- Task is complete ONLY when ALL stages reach \`done\` status`;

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

        // Update context todos for reminder tracking
        if (context) {
          (context as { todos?: unknown }).todos = todos;
        }

        const total = todos.length;
        const completed = todos.filter((t) => t.status === "done").length;
        const current = todos.find((t) => t.status === "in_progress")?.content;
        const next = todos.find((t) => t.status === "pending")?.content;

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

        return { completed, total, reminder };
      },
    }),
  }),
};
