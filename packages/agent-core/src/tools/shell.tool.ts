/**
 * Shell (execute) tool — server config.
 * Ported from myna's shell.tool.ts.
 */

import { tool, zodSchema } from "ai";

import { DataPartEvent } from "@zapvol/common";
import type { ServerToolConfig } from "@zapvol/common";
import { shellBaseConfig, shellInputSchema, type ShellOutput } from "@zapvol/common/tools/shell.tool";

import { truncateString } from "../compaction/utils";
import type { ZapvolContext } from "../context";

const SHELL_PROMPT = `### Execute Tool \`execute\`

Run shell commands, scripts, builds, and tests. Working directory is workspace root.

- Prefer dedicated tools: \`read_file\` over cat, \`glob\` over find, \`grep\` tool over grep command
- Chain commands with \`&&\` or \`;\` (no newlines)`;

const SHELL_DESCRIPTION = `Execute a shell command in the sandbox.
Returns exit code and stdout/stderr output. Timeout: 30 seconds.
Prefer dedicated filesystem tools (read_file, glob, grep) over shell equivalents.`;

export const shellServerConfig: ServerToolConfig<typeof shellInputSchema, ShellOutput> = {
  ...shellBaseConfig,
  requiredCapabilities: ["shell"],
  prompt: async () => SHELL_PROMPT,

  compact: (_toolName, _input, output, { budget, level }) => {
    const result = output.result as string | undefined;
    if (!result || result.length <= budget) return undefined;
    const compactedResult =
      level === "summary"
        ? result.slice(0, budget) + `...[truncated ${result.length - budget} chars]`
        : truncateString(result, budget >> 1, budget >> 1);
    return { output: { ...output, result: compactedResult } };
  },

  createTools: async () => ({
    [shellBaseConfig.name]: tool({
      description: SHELL_DESCRIPTION,
      inputSchema: zodSchema(shellInputSchema),
      execute: async ({ command }, { experimental_context, toolCallId }): Promise<ShellOutput> => {
        const ctx = experimental_context as ZapvolContext | undefined;
        if (!ctx?.sandbox) throw new Error("Sandbox is required for shell execution");

        return ctx.sandbox.execute({
          command,
          timeout: 30,
          onStdout: (line: string) => {
            ctx.writeTransient(DataPartEvent.TOOL_STREAM, {
              toolCallId,
              chunk: { kind: "shell", type: "stdout", line },
            });
          },
          onStderr: (line: string) => {
            ctx.writeTransient(DataPartEvent.TOOL_STREAM, {
              toolCallId,
              chunk: { kind: "shell", type: "stderr", line },
            });
          },
        });
      },
    }),
  }),
};
