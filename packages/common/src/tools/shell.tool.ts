/**
 * Shell 工具 - 共享定义
 */

import { z } from "zod";

import { TOOL_NAME_EXECUTE } from "../ai/constants";
import type { BaseToolConfig } from "../types/tool";

/** Per-call timeout 上限(秒)。低于 stepMs 300s,给同 step 内其它 tool / LLM 留 60s 余量。 */
export const SHELL_MAX_TIMEOUT_SEC = 240;
/** 默认 timeout(秒)—— 跟 sandbox 内 bash 默认对齐。 */
export const SHELL_DEFAULT_TIMEOUT_SEC = 30;

export const shellInputSchema = z.object({
  command: z.string().min(1).describe("The shell command to execute"),
  timeout: z
    .number()
    .int()
    .min(5)
    .max(SHELL_MAX_TIMEOUT_SEC)
    .optional()
    .describe(
      `Max seconds to wait for the command (default ${SHELL_DEFAULT_TIMEOUT_SEC}, max ${SHELL_MAX_TIMEOUT_SEC}). ` +
        `Raise only for builds / installs / test suites that genuinely need it. ` +
        `For anything > ${SHELL_MAX_TIMEOUT_SEC}s, write a script and run it in the background, then use wait_and_resume.`,
    ),
});

export type ShellInput = z.infer<typeof shellInputSchema>;

export type { ExecutionResult as ShellOutput } from "../types/sandbox";

export const shellBaseConfig: BaseToolConfig<typeof shellInputSchema> = {
  name: TOOL_NAME_EXECUTE,
  inputSchema: shellInputSchema,
};
