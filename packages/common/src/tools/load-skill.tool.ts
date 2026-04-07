/**
 * LoadSkill 工具 - 共享定义
 */

import { z } from "zod";

import { TOOL_NAME_LOAD_SKILL } from "../ai/constants";
import type { BaseToolConfig } from "../types/tool";

export const loadSkillInputSchema = z.object({
  skill_name: z.string().describe("The name of the skill to load"),
  path: z.string().optional().default("SKILL.md").describe("Relative path within the skill directory."),
});

export type LoadSkillInput = z.infer<typeof loadSkillInputSchema>;

export type LoadSkillOutput = {
  skillName: string;
  path: string;
  content: string;
};

export const loadSkillBaseConfig: BaseToolConfig<typeof loadSkillInputSchema> = {
  name: TOOL_NAME_LOAD_SKILL,
  inputSchema: loadSkillInputSchema,
};
