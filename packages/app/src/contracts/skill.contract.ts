import type { Skill, SkillDetail, SkillListData, SkillSource } from "@aibuddy/common";

export type { SkillListData };

export interface SkillClient {
  list(): Promise<SkillListData>;
  getDetail(name: string, source?: SkillSource): Promise<SkillDetail>;
  getFile(name: string, source: SkillSource, filePath: string): Promise<{ path: string; content: string }>;
  install(name: string, source?: string): Promise<Skill>;
  update(name: string, data: { enabled?: boolean }): Promise<Skill>;
  toggle(name: string, source: SkillSource, enabled: boolean): Promise<{ name: string; enabled: boolean }>;
  remove(name: string, source?: SkillSource): Promise<void>;

  /**
   * Upload a zip bundle containing one skill. The zip MUST include
   * `SKILL.md` at its root (or inside a single top-level directory). The
   * server unzips, validates frontmatter, persists to the user's scope, and
   * marks the skill enabled.
   */
  uploadSkill(file: File): Promise<{ name: string }>;
}
