/**
 * ReadSkill 工具 - 共享定义
 */

import { z } from "zod";

import { TOOL_NAME_READ_SKILL } from "../ai/constants";
import type { BaseToolConfig } from "../types/tool";

export const readSkillInputSchema = z.object({
  skill_name: z.string().describe("The name of the skill to read"),
  path: z.string().optional().default("SKILL.md").describe("Relative path within the skill directory."),
});

export type ReadSkillInput = z.infer<typeof readSkillInputSchema>;

export type ReadSkillOutput = {
  skillName: string;
  path: string;
  content: string;
};

export const readSkillBaseConfig: BaseToolConfig<typeof readSkillInputSchema> = {
  name: TOOL_NAME_READ_SKILL,
  inputSchema: readSkillInputSchema,
};
