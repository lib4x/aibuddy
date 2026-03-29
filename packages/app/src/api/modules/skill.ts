import type { Skill, SkillDetail, SkillSource } from "@zapvol/common";

import type { SkillListData } from "../../contracts/skill.contract";
import type { RequestFn } from "../request";

export function createSkillModule(request: RequestFn) {
  return {
    list: () => request<SkillListData>("/api/skills"),

    getDetail: (name: string, source: SkillSource = "system") =>
      request<SkillDetail>(`/api/skills/${encodeURIComponent(name)}?source=${source}`),

    getFile: (name: string, source: SkillSource, filePath: string) =>
      request<{ path: string; content: string }>(
        `/api/skills/${encodeURIComponent(name)}/file?source=${source}&path=${encodeURIComponent(filePath)}`,
      ),

    install: (name: string, source?: string) =>
      request<Skill>("/api/skills", {
        method: "POST",
        body: JSON.stringify({ name, source }),
      }),

    update: (name: string, data: { enabled?: boolean }) =>
      request<Skill>(`/api/skills/${encodeURIComponent(name)}`, {
        method: "PATCH",
        body: JSON.stringify(data),
      }),

    toggle: (name: string, source: SkillSource, enabled: boolean) =>
      request<{ name: string; enabled: boolean }>(`/api/skills/${encodeURIComponent(name)}?source=${source}`, {
        method: "PATCH",
        body: JSON.stringify({ enabled }),
      }),

    remove: (name: string) => request<void>(`/api/skills/${encodeURIComponent(name)}`, { method: "DELETE" }),
  };
}
