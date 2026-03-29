import type { Skill, SkillDetail, SkillSource } from "@zapvol/common";
import type { SkillListData, SkillService } from "@zapvol/app";

export function createDesktopSkillService(): SkillService {
  return {
    list: (): Promise<SkillListData> => window.electron.invoke("skill:list"),

    getDetail: (name: string, source: SkillSource = "system"): Promise<SkillDetail> =>
      window.electron.invoke("skill:detail", name, source),

    getFile: (name: string, source: SkillSource, filePath: string): Promise<{ path: string; content: string }> =>
      window.electron.invoke("skill:file", name, source, filePath),

    install: (name: string, source?: string): Promise<Skill> => window.electron.invoke("skill:install", name, source),

    update: (name: string, data: { enabled?: boolean }): Promise<Skill> =>
      window.electron.invoke("skill:update", name, data),

    toggle: (name: string, source: SkillSource, enabled: boolean): Promise<{ name: string; enabled: boolean }> =>
      window.electron.invoke("skill:toggle", name, source, enabled),

    remove: (name: string): Promise<void> => window.electron.invoke("skill:remove", name),
  };
}
