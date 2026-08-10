import type { Skill, SkillDetail, SkillListData, SkillSource } from "@aibuddy/common";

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

    remove: (name: string, source: SkillSource = "user") =>
      request<void>(`/api/skills/${encodeURIComponent(name)}?source=${source}`, { method: "DELETE" }),

    uploadSkill: (file: File) => {
      const form = new FormData();
      form.append("file", file);
      return request<{ name: string }>("/api/skills/upload", { method: "POST", body: form });
    },
  };
}
