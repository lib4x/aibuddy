/**
 * ViewSkill 工具 - 共享定义
 */

import { z } from "zod";

import { TOOL_NAME_VIEW_SKILL } from "../ai/constants";
import type { BaseToolConfig } from "../types/tool";

export const viewSkillInputSchema = z.object({
  skill_name: z.string().describe("The name of the skill to load"),
  path: z.string().optional().default("SKILL.md").describe("Relative path within the skill directory."),
});

export type ViewSkillInput = z.infer<typeof viewSkillInputSchema>;

/**
 * Failures surface here as a tool result rather than a thrown error — the
 * agent turn must keep going so compaction / next-step planning can react.
 */
export type ViewSkillErrorCode =
  | "skill_not_found"
  | "skill_file_not_found"
  | "skill_loop_aborted"
  | "skill_path_invalid"
  | "skill_copy_failed";

export type ViewSkillError = {
  code: ViewSkillErrorCode;
  message: string;
};

export type ViewSkillOutput = {
  skillName: string;
  path: string;
  content: string;
  /** Version tag (SKILL.md content hash) of the loaded skill. Absent on error.
   *  Lets the agent detect a mid-task edit — if the Available Skills list later
   *  shows a different version, the definition changed; reload with view_skill. */
  version?: string;
  error?: ViewSkillError;
};

export const viewSkillBaseConfig: BaseToolConfig<typeof viewSkillInputSchema> = {
  name: TOOL_NAME_VIEW_SKILL,
  inputSchema: viewSkillInputSchema,
};
