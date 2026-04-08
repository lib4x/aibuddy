import { tool, zodSchema } from "ai";

import type { ServerToolConfig } from "@zapvol/common";
import { completeBaseConfig, completeInputSchema, type CompleteOutput } from "@zapvol/common/tools/complete.tool";

import type { ZapvolContext } from "../context";

const COMPLETE_TOOL_PROMPT = `### Delivery: \`complete\`

Use for file-based deliverables with ongoing value: documents, reports, analysis, images, code that users will save,
reference, or share.

Files must be created before calling this tool. If using \`write_todos\`, all stages must be \`done\` before delivery.`;

const COMPLETE_TOOL_DESCRIPTION = `Deliver file-based artifacts to the user with structured tracking.

## When to Use

- Files are the primary deliverable (documents, reports, analysis, code)
- Task produces files users need to reference or share
- Deliverables with ongoing value that need structured tracking

## Key Rules

- MUST create files with \`write_file\` BEFORE calling this tool
- If using \`write_todos\`, ALL stages must be \`done\` before delivery
- Provide a clear summary of what was delivered`;

/**
 * Complete tool — delivers artifacts.
 *
 * Phase A: simplified (no sandbox file validation).
 * Phase C: will validate file paths via sandbox.
 */
export const completeServerConfig: ServerToolConfig<typeof completeInputSchema, CompleteOutput> = {
  ...completeBaseConfig,
  prompt: async () => COMPLETE_TOOL_PROMPT,
  createTools: async () => ({
    [completeBaseConfig.name]: tool({
      description: COMPLETE_TOOL_DESCRIPTION,
      inputSchema: zodSchema(completeInputSchema),
      execute: async ({ paths }, { experimental_context }): Promise<CompleteOutput> => {
        const ctx = experimental_context as ZapvolContext | undefined;
        const taskId = ctx?.taskId ?? "";

        // Phase C: validate file paths via sandbox
        return {
          taskId,
          artifacts: (paths ?? []).map((p) => ({ path: p, size: 0, fsType: "file" as const })),
        };
      },
    }),
  }),
};
