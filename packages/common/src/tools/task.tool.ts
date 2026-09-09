/**
 * Task 工具 - 共享定义
 *
 * Subagent 通过 complete 工具交付结果。task 工具的 output 透传 complete 工具
 * 收集到的 artifacts，并把路径从 subagent 视角翻译回主 workspace 视角。
 */

import { z } from "zod";

import { TOOL_NAME_TASK } from "../ai/constants";
import type { BaseToolConfig } from "../types/tool";
import type { Artifact, SkippedPath } from "./complete.tool";

export const taskInputSchema = z.object({
  subagent_type: z.string().describe("The type of subagent to spawn"),
  description: z.string().max(80).describe("Short label (3-7 words) for UI display and logs. Not the task itself."),
  prompt: z
    .string()
    .describe(
      "Self-contained task delegation. Must include goal, all required context (subagent has no conversation history), expected output / file deliverables, and scope boundaries. Treat as if writing for a contractor who knows nothing about the project.",
    ),
  output_language: z
    .string()
    .optional()
    .describe(
      "Language for all user-facing deliverables and the final summary (e.g. 'Chinese', 'English'). Set to the language you are serving the user in — the subagent has no conversation history and cannot infer it. Omit only when the brief is already unambiguously in that language.",
    ),
});

export type TaskInput = z.infer<typeof taskInputSchema>;

export interface TaskOutput {
  /** Subagent 在 complete() 中给出的总结。无 complete 调用时回落到 stream.text。 */
  summary: string;
  /** Complete 工具收集的交付文件，path 已翻译为主 workspace 视角的真实路径。 */
  artifacts: Artifact[];
  /** Complete 工具收集的失败路径（例如 subagent 申报了不存在的文件）。 */
  skipped?: SkippedPath[];
  status: "completed" | "aborted" | "error";
  steps: number;
}

export const taskBaseConfig: BaseToolConfig<typeof taskInputSchema> = {
  name: TOOL_NAME_TASK,
  inputSchema: taskInputSchema,
};
