import type { Project } from "@zapvol/common";
import type { ProjectClient } from "@zapvol/app";

export function createProjectClient(): ProjectClient {
  return {
    list: (): Promise<Project[]> => window.electron.invoke("project:list"),
    get: (id: string): Promise<Project> => window.electron.invoke("project:get", id),
    create: (data): Promise<Project> => window.electron.invoke("project:create", data),
    update: (id, data): Promise<Project> => window.electron.invoke("project:update", id, data),
    remove: (id: string): Promise<void> => window.electron.invoke("project:remove", id),
  };
}
