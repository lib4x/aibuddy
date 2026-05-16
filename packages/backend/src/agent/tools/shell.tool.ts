/**
 * Shell (execute) tool — server config.
 * Ported from myna's shell.tool.ts.
 */

import { tool, zodSchema } from "ai";

import { DataPartEvent } from "@zapvol/common";
import { shellBaseConfig, shellInputSchema, type ShellOutput } from "@zapvol/common/tools/shell.tool";

import type { ZapvolContext } from "../context";
import type { ServerToolConfig } from "./types";

const SHELL_INSTRUCTIONS = `### Execute Tool \`execute\`

Run shell commands in the sandbox workspace. Prefer dedicated tools (\`read_file\`, \`glob\`, \`grep\`) over shell equivalents.

**Complexity rule**: inline only simple one-liners (≤3 chained commands, <200 chars). Anything more complex — loops, conditionals, heredocs, nested substitutions，multi-step pipelines — \`write_file\` first, then execute.`;

const SHELL_DESCRIPTION = `Execute a shell command in the sandbox. Returns exit code and stdout/stderr output.

## When to Use
- Running builds, tests, linters, or package managers
- Installing dependencies or invoking scripts
- System commands that have no dedicated tool equivalent

## Constraints
- Timeout: 30 seconds per call — break long-running operations into smaller steps
- Stateless: the shell does not persist state between calls — chain dependent commands with \`&&\` or \`;\`
- No multiline: inline commands must be a single line (no newlines)`;

export const shellServerConfig: ServerToolConfig<typeof shellInputSchema, ShellOutput> = {
  ...shellBaseConfig,
  requiredCapabilities: ["shell"],
  prompt: async () => SHELL_INSTRUCTIONS,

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
};
