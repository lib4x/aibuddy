/**
 * Complete 工具 - 共享定义
 */

import { z } from "zod";

import { TOOL_NAME_COMPLETE } from "../ai/constants";
import type { BaseToolConfig } from "../types/tool";

export const completeInputSchema = z.object({
  summary: z.string().describe("Summary of what was delivered overall."),
  paths: z
    .array(z.string().describe("The absolute path to the file to deliver."))
    .describe("Array of artifact paths to deliver."),
});

export type CompleteInput = z.infer<typeof completeInputSchema>;

export interface Artifact {
  path: string;
  size: number;
  fsType: "file" | "directory" | "symlink";
  modifiedAt?: string;
}

export interface SkippedPath {
  path: string;
  reason: string;
}

export interface CompleteOutput {
  taskId: string;
  artifacts?: Artifact[];
  skipped?: SkippedPath[];
  /** Set when delivery is blocked (e.g. todos not all done) */
  blocked?: string;
}

export const completeBaseConfig: BaseToolConfig<typeof completeInputSchema> = {
  name: TOOL_NAME_COMPLETE,
  inputSchema: completeInputSchema,
};
