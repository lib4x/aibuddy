/**
 * Shell 工具 - 共享定义
 */

import { z } from "zod";

import { TOOL_NAME_EXECUTE } from "../ai/constants";
import type { BaseToolConfig } from "../types/tool";

export const shellInputSchema = z.object({
  command: z.string().min(1).describe("The shell command to execute"),
});

export type ShellInput = z.infer<typeof shellInputSchema>;

export type { ExecutionResult as ShellOutput } from "../types/sandbox";

export const shellBaseConfig: BaseToolConfig<typeof shellInputSchema> = {
  name: TOOL_NAME_EXECUTE,
  inputSchema: shellInputSchema,
};
