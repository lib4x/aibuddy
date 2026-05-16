import { tool, zodSchema } from "ai";

import {
  completeBaseConfig,
  completeInputSchema,
  type Artifact,
  type CompleteOutput,
  type SkippedPath,
} from "@zapvol/common/tools/complete.tool";

import type { ZapvolContext } from "../context";
import type { ServerToolConfig } from "./types";

const COMPLETE_TOOL_INSTRUCTIONS = `### Delivery: \`complete\`

Direct text responses do not need this tool — only use it when files are the primary deliverable.`;

const COMPLETE_TOOL_DESCRIPTION = `Deliver file-based artifacts to the user with structured tracking.

## When to Use

- Files are the primary deliverable (documents, reports, analysis, code)
- Task produces files users need to reference or share
- Deliverables with ongoing value that need structured tracking

## Rules

- Create files with \`write_file\` before calling this tool — the tool validates file paths, so non-existent files will be rejected
- If using \`write_todos\`, all stages should be \`done\` before delivery — this ensures the deliverable is complete and verified
- Provide a clear summary of what was delivered

## Example

After creating files with \`write_file\`:
\`\`\`json
{
  "summary": "Competitive pricing analysis with 3 tiers. Includes market comparison data and margin projections.",
  "paths": [
    "/workspace/output/pricing-analysis.md",
    "/workspace/output/competitor-comparison.xlsx"
  ]
}
\`\`\``;

/**
 * Complete tool — delivers artifacts with sandbox file validation.
 */
export const completeServerConfig: ServerToolConfig<typeof completeInputSchema, CompleteOutput> = {
  ...completeBaseConfig,
  prompt: async () => COMPLETE_TOOL_INSTRUCTIONS,
  createTools: async () => ({
    [completeBaseConfig.name]: tool({
      description: COMPLETE_TOOL_DESCRIPTION,
      inputSchema: zodSchema(completeInputSchema),
      execute: async ({ paths }, { experimental_context }): Promise<CompleteOutput> => {
        const ctx = experimental_context as ZapvolContext | undefined;
        const taskId = ctx?.taskId ?? "";
        const sandbox = ctx?.sandbox;

        // Block delivery if todos exist and not all are done
        if (ctx?.todos?.some((t) => t.status !== "done")) {
          const pending = ctx.todos.filter((t) => t.status !== "done").map((t) => t.content);
          return {
            taskId,
            blocked: `Cannot deliver: ${pending.length} stage(s) not done yet: ${pending.join(", ")}. Mark all stages as done first.`,
          };
        }

        if (!sandbox || !paths?.length) {
          return { taskId };
        }

        const artifacts: Artifact[] = [];
        const skipped: SkippedPath[] = [];

        await Promise.all(
          paths.map(async (p) => {
            try {
              const info = await sandbox.getFileInfo(p);
              if (info) {
                artifacts.push({
                  path: p,
                  size: info.size ?? 0,
                  fsType: info.type,
                  modifiedAt: info.modifiedAt?.toISOString(),
                });
              } else {
                skipped.push({ path: p, reason: "文件不存在" });
              }
            } catch {
              skipped.push({ path: p, reason: "无法获取文件信息" });
            }
          }),
        );

        return {
          taskId,
          ...(artifacts.length > 0 && { artifacts }),
          ...(skipped.length > 0 && { skipped }),
        };
      },
    }),
  }),
};
