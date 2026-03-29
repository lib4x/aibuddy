/**
 * Task 工具 - 共享定义
 */

import { z } from "zod";

import { TOOL_NAME_TASK } from "../ai/constants";
import type { BaseToolConfig } from "../types/tool";

export const taskInputSchema = z.object({
  subagent_type: z.string().describe("The type of subagent to spawn"),
  description: z.string().describe("A clear, unambiguous task description that can be fully delegated"),
  instructions: z.string().optional().describe("Optional additional instructions or constraints"),
});

export type TaskInput = z.infer<typeof taskInputSchema>;

export type TaskOutput = {
  message?: any;
  summary?: string;
};

export const taskBaseConfig: BaseToolConfig<typeof taskInputSchema> = {
  name: TOOL_NAME_TASK,
  inputSchema: taskInputSchema,
};
