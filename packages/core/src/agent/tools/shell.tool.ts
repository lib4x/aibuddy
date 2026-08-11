/**
 * Shell (execute) tool — server config.
 * Ported from myna's shell.tool.ts.
 */

import { zodSchema } from "ai";

import { DataPartEvent, withDeadline } from "@aibuddy/common";
import {
  SHELL_DEFAULT_TIMEOUT_SEC,
  SHELL_MAX_TIMEOUT_SEC,
  shellBaseConfig,
  shellInputSchema,
  type ShellOutput,
} from "@aibuddy/common/tools/shell.tool";

import { defineTool } from "./define-tool";
import { compacted } from "./tool-compact-helpers";
import { emitHeartbeatsUntil } from "./tool-heartbeat";
import type { ServerToolConfig, ToolBuildDeps } from "./types";

/** sandbox 内 bash 的 timeout 加多少给网络往返 / sandbox 调度,作为 JS-side hard wall。
 *  正常路径不会触发;触发 = 远程 sandbox 网络断 / SDK 不响应 signal,模型立刻拿到 tool-error,
 *  不用等 stepMs 5 分钟。 */
const SHELL_NETWORK_GRACE_MS = 30_000;

/**
 * Execution-time output cap (Hermes §10 layer-1 — the root-cause, highest-ROI defense: bound the
 * output BEFORE it enters context, not after via compaction). A single `npm test` / `cat bigfile`
 * can dump megabytes; uncapped that is the dominant source of context-tail bloat. Unlike the other
 * tools (`read_file` limit=500, `grep` maxMatches=1000, `glob` maxResults=1000), shell had no cap.
 *
 * ~30K chars ≈ 7.5K tokens — a generous ceiling for one command. Keep the HEAD (the command's main
 * output starts here) and the TAIL (exit summary + errors usually land here), drop the middle with a
 * marker telling the agent how much was cut and how to recover (re-run narrower). The full output
 * still streams to the UI verbatim (onStdout/onStderr) — only the model-context copy is bounded.
 */
export const SHELL_MAX_OUTPUT_CHARS = 30_000;

export function capShellOutput(result: string): string {
  if (result.length <= SHELL_MAX_OUTPUT_CHARS) return result;
  const head = Math.floor(SHELL_MAX_OUTPUT_CHARS * 0.6);
  const tail = SHELL_MAX_OUTPUT_CHARS - head;
  const dropped = result.length - head - tail;
  return `${result.slice(0, head)}\n\n…[${dropped} chars truncated to save context — re-run narrower (grep / head / tail / redirect to a file + read_file) to see the omitted middle]…\n\n${result.slice(-tail)}`;
}

/**
 * Shell 指令随 sandbox 平台变化 —— 这是 prompt 里唯一会变的部分。模型必须知道自己
 * 跑在 PowerShell(Windows)还是 POSIX sh(Linux/macOS)下，否则会拼出错误语法
 * （例：在 PowerShell 下用 bash 的 `rm -rf`/`$VAR`，或反过来）。
 * platform === sandbox.summary.platform === process.platform。
 */
function buildShellInstructions(platform: string): string {
  const shellLine =
    platform === "win32"
      ? `**Shell**: PowerShell — write PowerShell syntax, not bash/cmd. You are already inside PowerShell, so do NOT wrap commands in \`powershell -Command "..."\`. Chain dependent commands with \`;\`.`
      : `**Shell**: POSIX sh (Linux/macOS) — write bash syntax; chain with \`&&\` / \`;\`.`;

  return `### Execute Tool \`execute\`

Run shell commands in the sandbox workspace. Prefer dedicated tools (\`read_file\`, \`glob\`, \`grep\`) over shell equivalents.

${shellLine}

**Complexity rule**: inline only simple one-liners (≤3 chained commands, <200 chars). Anything more complex — loops, conditionals, heredocs, nested substitutions，multi-step pipelines — \`write_file\` first, then execute.`;
}

const SHELL_DESCRIPTION = `Execute a shell command in the sandbox. Returns exit code and stdout/stderr output.

## When to Use
- Running builds, tests, linters, or package managers
- Installing dependencies or invoking scripts
- System commands that have no dedicated tool equivalent

## Constraints
- Default timeout: ${SHELL_DEFAULT_TIMEOUT_SEC} seconds per call. Raise via \`timeout\` param up to ${SHELL_MAX_TIMEOUT_SEC}s for builds / installs / test suites. For longer jobs run them in the background (\`nohup ... &\`) and use \`wait_and_resume\` to poll.
- Stateless: the shell does not persist state between calls — chain dependent commands in a single call using the shell-specific separator noted in the instructions
- No multiline: inline commands must be a single line (no newlines)
- Output cap: stdout/stderr over ${SHELL_MAX_OUTPUT_CHARS.toLocaleString()} chars is truncated to a head+tail window (exit code always preserved). For large output, narrow it at the source — pipe through \`grep\`/\`head\`/\`tail\`, or redirect to a file and \`read_file\` the slice you need`;

export const shellServerConfig: ServerToolConfig<typeof shellInputSchema, ShellOutput> = {
  ...shellBaseConfig,
  instructions: async (deps: ToolBuildDeps) => buildShellInstructions(deps.sandbox!.summary.platform),

  createTools: async (_deps: ToolBuildDeps) => ({
    [shellBaseConfig.name]: defineTool({
      description: SHELL_DESCRIPTION,
      inputSchema: zodSchema(shellInputSchema),
      // Async generator: heartbeats keep the SDK chunk timeout (chunkMs, default 120s) alive while a
      // long command runs. stdout/stderr stream to the UI via writeTransient — a different stream
      // plane that does NOT reset chunkMs — so without a heartbeat any command > chunkMs would abort
      // the whole stream regardless of the `timeout` param. See the ai-sdk/stream-timeouts doc.
      execute: async function* (
        { command, timeout },
        { abortSignal, toolCallId, context },
      ): AsyncGenerator<ShellOutput> {
        const ctx = context;
        const timeoutSec = timeout ?? SHELL_DEFAULT_TIMEOUT_SEC;
        // JS-side hard wall = sandbox-side budget + 网络余量。Node sandbox 永远不触发
        // (本地 spawn 跟 sandbox 内 bash 等价);远程 sandbox (e2b/daytona) HTTP/WS 卡死时
        // 这条防线立刻 release executeToolCall,不依赖 SDK 是否正确实现 AbortSignal。
        const hardWallMs = timeoutSec * 1000 + SHELL_NETWORK_GRACE_MS;
        const startedAt = Date.now();

        const exec = withDeadline(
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

        // Plane-A heartbeat: empty ShellOutput snapshots re-arm chunkMs while the command runs. They
        // carry no stdout (the UI already has it via the stream above → no redundant second copy) and
        // never reach the model context — only the final yield below does.
        yield* emitHeartbeatsUntil(exec, () => ({
          exitCode: -1,
          result: "",
          executionTime: Date.now() - startedAt,
        }));

        const out = await exec; // rethrows on failure / deadline → surfaces as tool-error
        // Layer-1 cap: bound the model-context copy of the output (the UI already got it all via
        // the stdout/stderr stream above). exitCode + timing are preserved untouched.
        yield { ...out, result: capShellOutput(out.result) };
      },
    }),
  }),

  compact: ({ input, output }) => {
    const result = output.result as string | undefined;
    const lines = result?.split("\n") ?? [];
    return compacted({
      output: {
        command: input.command,
        exitCode: output.exitCode,
        totalLines: lines.length,
        totalChars: result?.length ?? 0,
        executionTime: output.executionTime,
      },
    });
  },
};
