/**
 * Shell (execute) tool — server config.
 * Ported from myna's shell.tool.ts.
 */

import { tool, zodSchema } from "ai";

import { DataPartEvent } from "@zapvol/common";
import type { ServerToolConfig } from "@zapvol/common";
import { shellBaseConfig, shellInputSchema, type ShellOutput } from "@zapvol/common/tools/shell.tool";

import type { ZapvolContext } from "../context";

const SHELL_PROMPT = `### Execute Tool \`execute\`

Run shell commands, scripts, builds, and tests. Working directory is workspace root.
Prefer dedicated tools over shell equivalents: \`read_file\` over cat, \`glob\` over find, \`grep\` tool over grep command.`;

const SHELL_DESCRIPTION = `Execute a shell command in the sandbox. Returns exit code and stdout/stderr output.

## When to Use

- Running builds, tests, linters, or package managers
- Installing dependencies or running scripts
- System commands that have no dedicated tool equivalent

## Rules

- Commands time out after 30 seconds — break long-running operations into smaller steps
- Chain commands with \`&&\` or \`;\` (no newlines) — the shell does not persist state between calls
- For multi-line or complex scripts (loops, heredocs, intricate quoting), first write the script to a file via \`write_file\`, then execute it (e.g. \`bash script.sh\`) — do NOT inline complex scripts as a single command, escaping is unreliable`;

export const shellServerConfig: ServerToolConfig<typeof shellInputSchema, ShellOutput> = {
  ...shellBaseConfig,
  requiredCapabilities: ["shell"],
  prompt: async () => SHELL_PROMPT,

  compact: (_toolName, input, output) => {
    const result = output.result as string | undefined;
    const lines = result?.split("\n") ?? [];
    return {
      output: {
        command: input.command,
        exitCode: output.exitCode,
        totalLines: lines.length,
        totalChars: result?.length ?? 0,
        executionTime: output.executionTime,
      },
    };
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
