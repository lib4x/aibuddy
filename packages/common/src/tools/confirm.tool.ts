/**
 * Confirm 工具 - 共享定义
 */

import { z } from "zod";

import { TOOL_NAME_CONFIRM } from "../ai/constants";
import type { BaseToolConfig } from "../types/tool";

export const confirmInputSchema = z.object({
  message: z.string().describe("Description of the dangerous action and its potential impact."),
});

export type ConfirmInput = z.infer<typeof confirmInputSchema>;

export type ConfirmOutput = {
  confirmed: boolean;
};

export const confirmBaseConfig: BaseToolConfig<typeof confirmInputSchema> = {
  name: TOOL_NAME_CONFIRM,
  inputSchema: confirmInputSchema,
};
