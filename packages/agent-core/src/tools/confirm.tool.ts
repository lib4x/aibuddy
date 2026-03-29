import { tool, zodSchema } from "ai";

import type { ServerToolConfig } from "@zapvol/common";
import { confirmBaseConfig, confirmInputSchema, type ConfirmOutput } from "@zapvol/common/tools/confirm.tool";

const CONFIRM_TOOL_PROMPT = `### Safety Confirmation: \`confirm\`

Safety first: confirm dangerous operations before execution. Never proceed with destructive or irreversible actions
without explicit user approval.

Dangerous operations include deletions, destructive database commands (DROP, TRUNCATE, DELETE without WHERE),
destructive shell commands (rm, rm -rf, rmdir, etc.), modifying system configurations or environment variables,
overwriting critical files (.env, package.json, config files, etc.), batch operations affecting multiple files (10+ files),
and any irreversible actions that cannot be easily undone.

If rejected, stop or propose safer alternatives.`;

const CONFIRM_TOOL_DESCRIPTION = `Request explicit user confirmation before executing dangerous or irreversible operations.

## When to Use

- Deleting files or directories
- Destructive database/shell commands
- Modifying system configs or critical files
- Batch operations affecting 10+ files
- Any irreversible operations

## Key Rules

- MUST confirm BEFORE executing the dangerous action
- Message must describe what will happen and potential impact
- If rejected, suggest safer alternatives or stop`;

/**
 * HITL tool — no execute function.
 */
export const confirmServerConfig: ServerToolConfig<typeof confirmInputSchema, ConfirmOutput> = {
  ...confirmBaseConfig,
  prompt: async () => CONFIRM_TOOL_PROMPT,
  createTools: async () => ({
    [confirmBaseConfig.name]: tool({
      description: CONFIRM_TOOL_DESCRIPTION,
      inputSchema: zodSchema(confirmInputSchema),
    }),
  }),
};
