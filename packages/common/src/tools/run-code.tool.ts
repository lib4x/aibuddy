/**
 * RunCode 工具 - 共享定义
 */

import { z } from "zod";

import { TOOL_NAME_RUN_CODE } from "../ai/constants";
import type { BaseToolConfig } from "../types/tool";

export const runCodeInputSchema = z.object({
  title: z.string().optional().describe("Optional short title describing what this code does"),
  code: z.string().min(1).describe("Code to execute in the sandbox"),
  language: z.string().optional().default("python").describe("Programming language"),
});

export type RunCodeInput = z.infer<typeof runCodeInputSchema>;

export interface CodeArtifact {
  type: string;
  data: string;
}

export type RunCodeOutput = {
  exitCode: number;
  output: string;
  artifacts: CodeArtifact[];
  hasError: boolean;
};

export const runCodeBaseConfig: BaseToolConfig<typeof runCodeInputSchema> = {
  name: TOOL_NAME_RUN_CODE,
  inputSchema: runCodeInputSchema,
};
