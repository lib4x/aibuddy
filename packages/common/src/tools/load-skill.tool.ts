/**
 * LoadSkill 工具 - 共享定义
 */

import { z } from "zod";

import { TOOL_NAME_VIEW_SKILL } from "../ai/constants";
import type { BaseToolConfig } from "../types/tool";

export const loadSkillInputSchema = z.object({
  skill_name: z.string().describe("The name of the skill to load"),
  path: z.string().optional().default("SKILL.md").describe("Relative path within the skill directory."),
});

export type LoadSkillInput = z.infer<typeof loadSkillInputSchema>;

/**
 * Failures surface here as a tool result rather than a thrown error — the
 * agent round must keep going so compaction / next-step planning can react.
 *
 * Codes:
 *   - skill_not_found         skill_name doesn't match a registered skill
 *   - skill_file_not_found    path didn't resolve to a readable file
 *   - skill_load_failed       generic IO / parse / dependency-install failure
 *   - skill_loop_aborted      same skill loaded too many times in this round
 *   - skill_kill_switched     global kill switch is on; tool refuses to act
 *   - skill_path_invalid      path traversal (`..`, absolute, symlink) rejected
 */
export type LoadSkillError = {
  code:
    | "skill_not_found"
    | "skill_file_not_found"
    | "skill_load_failed"
    | "skill_loop_aborted"
    | "skill_kill_switched"
    | "skill_path_invalid";
  message: string;
};

export type LoadSkillOutput = {
  skillName: string;
  path: string;
  content: string;
  error?: LoadSkillError;
};

export const loadSkillBaseConfig: BaseToolConfig<typeof loadSkillInputSchema> = {
  name: TOOL_NAME_VIEW_SKILL,
  inputSchema: loadSkillInputSchema,
};
