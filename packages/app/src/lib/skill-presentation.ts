import type { Skill, SkillDetail } from "@aibuddy/common";

import { humanizeSkillName } from "./skill-category";

/** Keep existing covers uploaded with the old, misconfigured asset hostname usable. */
export function skillCoverUrl(url: string | undefined): string | undefined {
  if (!url) return undefined;
  return url.replace(/^https?:\/\/assets\.aibuddy\.com(?=\/|$)/i, "https://assets.aibuddy.day");
}

/** One locale fallback policy for the gallery, detail and admin preview. */
export function skillDisplayName(
  skill: Pick<Skill, "name" | "displayName" | "displayNameZh">,
  language: string,
): string {
  return (
    (language.startsWith("zh") ? skill.displayNameZh || skill.displayName : skill.displayName) ||
    humanizeSkillName(skill.name)
  );
}

export function skillSummary(
  skill: Pick<Skill, "summary" | "summaryZh" | "description" | "descriptionZh">,
  language: string,
): string {
  return language.startsWith("zh")
    ? skill.summaryZh || skill.summary || skill.descriptionZh || skill.description
    : skill.summary || skill.description;
}

export function skillExamplePrompts(
  skill: Pick<SkillDetail, "examplePrompts" | "examplePromptsZh">,
  language: string,
): string[] {
  return (
    (language.startsWith("zh") && skill.examplePromptsZh?.length
      ? skill.examplePromptsZh
      : skill.examplePrompts?.length
        ? skill.examplePrompts
        : skill.examplePromptsZh) ?? []
  );
}
