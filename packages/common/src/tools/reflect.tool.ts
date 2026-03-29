/**
 * Reflect 工具 - 共享定义
 */

import { z } from "zod";

import { TOOL_NAME_REFLECT } from "../ai/constants";
import type { BaseToolConfig } from "../types/tool";

export const reflectInputSchema = z.object({
  thoughts: z.string().describe("Your detailed reflection on progress, findings, gaps, and next steps"),
});

export type ReflectInput = z.infer<typeof reflectInputSchema>;

export type ReflectOutput = {
  type: "reflection";
  content: string;
};

export const reflectBaseConfig: BaseToolConfig<typeof reflectInputSchema> = {
  name: TOOL_NAME_REFLECT,
  inputSchema: reflectInputSchema,
};
