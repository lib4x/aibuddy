/**
 * LoadSkill tool — server config.
 *
 * Two-phase loading:
 *   Phase 1 (startup) — skill summaries injected into tool description + system prompt
 *   Phase 2 (runtime) — agent calls load_skill → load full content on demand
 *
 * Skill content is returned as tool result; agent reads and follows instructions.
 */

import { tool, zodSchema } from "ai";
import { z } from "zod";

import type { ServerToolConfig } from "@zapvol/common";
import { loadSkillBaseConfig, LoadSkillInput, type LoadSkillOutput } from "@zapvol/common/tools/load-skill.tool";

import type { ZapvolContext } from "../context";
import { interpolatePrompt } from "../prompts/interpolate";
import { skillRegistry } from "../skill-registry";

// ============================================================================
// Prompt templates
// ============================================================================

const SKILLS_PARTIAL_PROMPT = `## Skills

You have access to a skills library via the \`load_skill\` tool. Each skill provides specialized knowledge and structured
workflows for a specific domain.

**Skills directory:** \`{{SKILLS_DIR}}\`

**Available Skills:**

{{SKILL_LIST}}

**Principles:**

- When the user's task matches a skill's domain, activate that skill before proceeding
- Once activated, follow the skill's instructions precisely
- Only activate one skill at a time unless the task clearly spans multiple domains
- Never activate the same skill twice in one conversation`;

const SKILLS_TOOL_DESCRIPTION = `Loads skill content from the skills library by **skill name** and optional **path**. Use this tool (not read_file) for all skill-related files.

## Overview

Skills provide specialized capabilities and domain knowledge. Each skill has a **name** (shown in the list below). You pass that name to load_skill; the tool returns the file content.

{{SKILL_LIST}}

## Parameters

- **skill_name** (required): The skill name from the list above
- **path** (optional, default \`"SKILL.md"\`): Relative path within the skill directory

## When to Use load_skill

- **Domain match**: The user's request fits a skill's description
- **Structured workflow**: You need the step-by-step process defined in a skill
- **Skill references**: The main SKILL.md instructs you to load a reference file

## Rules

- **Use the exact skill name** from the list above
- **Use path for references**: load_skill(skill_name="x", path="references/guide.md")
- **Do not invent skills** — only use skill names that appear in the available skills list
- After the tool returns, read and follow the skill's instructions from the returned content`;

// ============================================================================
// ServerToolConfig
// ============================================================================

export const loadSkillServerConfig: ServerToolConfig<typeof loadSkillBaseConfig.inputSchema, LoadSkillOutput> = {
  ...loadSkillBaseConfig,

  compact: (_toolName, _input, output) => {
    const content = output.content as string | undefined;
    return {
      output: {
        skillName: output.skillName,
        path: output.path,
        totalChars: content?.length ?? 0,
        totalLines: content?.split("\n").length ?? 0,
      },
    };
  },

  toClientOutput: (output) => {
    const o = output as LoadSkillOutput;
    return { skillName: o.skillName, path: o.path, content: "Skill activated." };
  },

  prompt: async (context: ZapvolContext) => {
    const skillsDir = context.sandbox.skillsDir;
    if (!skillsDir) return "";

    const formatted = await skillRegistry.formatForPrompt(skillsDir);
    if (!formatted) return "";

    return interpolatePrompt(SKILLS_PARTIAL_PROMPT, { SKILL_LIST: formatted, SKILLS_DIR: skillsDir });
  },

  createTools: async (context: ZapvolContext) => {
    const { sandbox } = context;
    const skillsDir = sandbox.skillsDir;
    if (!skillsDir) return {};

    const skills = await skillRegistry.getSummaries(skillsDir);
    if (skills.length === 0) return {};

    const names = skills.map((s) => s.name);
    const formatted = skills.map((s) => `- **${s.name}**: ${s.description}`).join("\n");
    const description = interpolatePrompt(SKILLS_TOOL_DESCRIPTION, {
      SKILL_LIST: formatted,
      SKILLS_DIR: skillsDir,
    });

    const dynamicInputSchema = z.object({
      skill_name: z.enum(names as [string, ...string[]]).describe(`The skill to load. Available skills:\n${formatted}`),
      path: z
        .string()
        .optional()
        .default("SKILL.md")
        .describe(
          "Relative path within the skill directory. Default: SKILL.md. Use e.g. references/guide.md for reference docs.",
        ),
    });

    const t = tool({
      description,
      inputSchema: zodSchema(dynamicInputSchema),
      execute: async ({ skill_name, path: filePath }: LoadSkillInput): Promise<LoadSkillOutput> => {
        await skillRegistry.ensureDependenciesInstalled(skill_name, sandbox);
        const result = await skillRegistry.loadFile(skill_name, filePath, sandbox);
        if (!result) {
          const available = (await skillRegistry.getNames(skillsDir)).join(", ");
          throw new Error(
            `Skill "${skill_name}" not found or file "${filePath}" does not exist. Available skills: ${available}`,
          );
        }
        return { skillName: skill_name, path: result.path, content: result.content };
      },
    });

    return { [loadSkillBaseConfig.name]: t };
  },
};
