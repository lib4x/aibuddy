/**
 * Complete 工具 - 共享定义
 */

import { z } from "zod";

import { TOOL_NAME_COMPLETE } from "../ai/constants";
import type { BaseToolConfig } from "../types/tool";

export const completeSuggestionSchema = z.object({
  label: z.string().describe("Chip text shown to the user, e.g. 'Export as PDF'"),
  message: z.string().describe("Sent as the user's next turn when this chip is tapped"),
  primary: z.boolean().optional().describe("Highlight as the recommended next action"),
});

export const completeInputSchema = z.object({
  summary: z.string().describe("Summary of what was delivered overall."),
  paths: z
    .array(z.string().describe("The absolute path to the file to deliver."))
    .describe("Array of artifact paths to deliver."),
  suggestions: z
    .array(completeSuggestionSchema)
    .max(3)
    .optional()
    .describe(
      "1–3 optional follow-up quick actions shown as tappable chips after delivery. Each chip sends `message` as the user's next turn. Omit when no clear next step exists.",
    ),
});

export type CompleteSuggestion = z.infer<typeof completeSuggestionSchema>;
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
