import { zodSchema } from "ai";

import { confirmBaseConfig, confirmInputSchema, type ConfirmOutput } from "@aibuddy/common/tools/confirm.tool";
import { defineTool } from "@aibuddy/tool";
import type { ServerToolConfig } from "@aibuddy/tool";

const CONFIRM_TOOL_INSTRUCTIONS = `### Safety: \`confirm\`

Before executing any dangerous or irreversible action, obtain explicit user approval.
If rejected, propose safer alternatives or stop. Never bypass this step.`;

const CONFIRM_TOOL_DESCRIPTION = `Request explicit user confirmation before executing dangerous or irreversible operations.

## When to Use

- Deleting files or directories
- Destructive database/shell commands
- Modifying system configs or critical files
- Batch operations affecting 10+ files
- Any irreversible operations

## Rules

- Always confirm before executing the dangerous action — once executed, destructive operations cannot be undone
- Message should describe what will happen and its potential impact, so the user can make an informed decision
- If rejected, suggest safer alternatives or stop`;

/**
 * HITL tool — no execute function.
 */
export const confirmServerConfig: ServerToolConfig<typeof confirmInputSchema, ConfirmOutput> = {
  ...confirmBaseConfig,
  instructions: async () => CONFIRM_TOOL_INSTRUCTIONS,
  createTools: async () => ({
    [confirmBaseConfig.name]: defineTool({
      description: CONFIRM_TOOL_DESCRIPTION,
      inputSchema: zodSchema(confirmInputSchema),
    }),
  }),

  // 已完成的确认 = 用户的批准/拒绝决定 → 压缩重建时归一化为 role=user 文本(见 normalize-parts)。
  normalize: ({ input, output }) =>
    `[Confirmation ${output.confirmed ? "approved" : "declined"} by user] ${input.message}`,
};
