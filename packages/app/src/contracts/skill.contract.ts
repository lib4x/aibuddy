import type { Skill, SkillDetail, SkillSource } from "@zapvol/common";

export interface SkillListData {
  system: Skill[];
  user: Skill[];
}

export interface SkillService {
  list(): Promise<SkillListData>;
  getDetail(name: string, source?: SkillSource): Promise<SkillDetail>;
  getFile(name: string, source: SkillSource, filePath: string): Promise<{ path: string; content: string }>;
  install(name: string, source?: string): Promise<Skill>;
  update(name: string, data: { enabled?: boolean }): Promise<Skill>;
  toggle(name: string, source: SkillSource, enabled: boolean): Promise<{ name: string; enabled: boolean }>;
  remove(name: string): Promise<void>;
}
