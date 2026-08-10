import type { Project } from "@aibuddy/common";

import type { RequestFn } from "../request";

export function createProjectModule(request: RequestFn) {
  return {
    list: () => request<Project[]>("/api/projects"),

    get: (id: string) => request<Project>(`/api/projects/${id}`),

    create: (data: { name: string; description?: string; color?: string; icon?: string }) =>
      request<Project>("/api/projects", {
        method: "POST",
        body: JSON.stringify(data),
      }),

    update: (
      id: string,
      data: {
        name?: string;
        description?: string | null;
        color?: string | null;
        icon?: string | null;
        isArchived?: boolean;
      },
    ) =>
      request<Project>(`/api/projects/${id}`, {
        method: "PATCH",
        body: JSON.stringify(data),
      }),

    remove: (id: string) => request<void>(`/api/projects/${id}`, { method: "DELETE" }),
  };
}
