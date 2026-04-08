import type { Skill, SkillDetail, SkillSource } from "@zapvol/common";

export interface SkillListData {
  system: Skill[];
  user: Skill[];
}

export interface SkillRepository {
  list(userId: string): Promise<SkillListData>;
  getDetail(name: string, source: SkillSource, userId: string): Promise<SkillDetail | null>;
  readFile(name: string, source: SkillSource, userId: string, filePath: string): Promise<string | null>;
  toggleEnabled(userId: string, name: string, source: SkillSource, enabled: boolean): Promise<void>;
}
