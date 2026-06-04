/**
 * Shell (execute) tool — server config.
 * Ported from myna's shell.tool.ts.
 */

import { tool, zodSchema } from "ai";

import { DataPartEvent, withDeadline } from "@zapvol/common";
import {
  SHELL_DEFAULT_TIMEOUT_SEC,
  SHELL_MAX_TIMEOUT_SEC,
  shellBaseConfig,
  shellInputSchema,
  type ShellOutput,
} from "@zapvol/common/tools/shell.tool";

import type { ZapvolContext } from "../context";
import type { ServerToolConfig } from "./types";

/** sandbox 内 bash 的 timeout 加多少给网络往返 / sandbox 调度,作为 JS-side hard wall。
 *  正常路径不会触发;触发 = 远程 sandbox 网络断 / SDK 不响应 signal,模型立刻拿到 tool-error,
 *  不用等 stepMs 5 分钟。 */
const SHELL_NETWORK_GRACE_MS = 30_000;

const SHELL_INSTRUCTIONS = `### Execute Tool \`execute\`

Run shell commands in the sandbox workspace. Prefer dedicated tools (\`read_file\`, \`glob\`, \`grep\`) over shell equivalents.

**Complexity rule**: inline only simple one-liners (≤3 chained commands, <200 chars). Anything more complex — loops, conditionals, heredocs, nested substitutions，multi-step pipelines — \`write_file\` first, then execute.`;

const SHELL_DESCRIPTION = `Execute a shell command in the sandbox. Returns exit code and stdout/stderr output.

## When to Use
- Running builds, tests, linters, or package managers
- Installing dependencies or invoking scripts
- System commands that have no dedicated tool equivalent

## Constraints
- Default timeout: ${SHELL_DEFAULT_TIMEOUT_SEC} seconds per call. Raise via \`timeout\` param up to ${SHELL_MAX_TIMEOUT_SEC}s for builds / installs / test suites. For longer jobs run them in the background (\`nohup ... &\`) and use \`wait_and_resume\` to poll.
- Stateless: the shell does not persist state between calls — chain dependent commands with \`&&\` or \`;\`
- No multiline: inline commands must be a single line (no newlines)`;

export const shellServerConfig: ServerToolConfig<typeof shellInputSchema, ShellOutput> = {
  ...shellBaseConfig,
  prompt: async () => SHELL_INSTRUCTIONS,

  createTools: async () => ({
    [shellBaseConfig.name]: tool({
      description: SHELL_DESCRIPTION,
      inputSchema: zodSchema(shellInputSchema),
      execute: async (
        { command, timeout },
        { abortSignal, experimental_context, toolCallId },
      ): Promise<ShellOutput> => {
        const ctx = experimental_context as ZapvolContext;
        const timeoutSec = timeout ?? SHELL_DEFAULT_TIMEOUT_SEC;
        // JS-side hard wall = sandbox-side budget + 网络余量。Node sandbox 永远不触发
        // (本地 spawn 跟 sandbox 内 bash 等价);远程 sandbox (e2b/daytona) HTTP/WS 卡死时
        // 这条防线立刻 release executeToolCall,不依赖 SDK 是否正确实现 AbortSignal。
        const hardWallMs = timeoutSec * 1000 + SHELL_NETWORK_GRACE_MS;
        return withDeadline(
          ctx.sandbox.execute({
            command,
            timeout: timeoutSec,
            signal: abortSignal,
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
          }),
          { ms: hardWallMs, signal: abortSignal, label: "shell.execute" },
        );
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
