import { ipcMain } from "electron";

import type { ProjectServiceInstance } from "@zapvol/backend";

const LOCAL_USER = "local-user";

export function registerProjectHandlers(projectService: ProjectServiceInstance) {
  ipcMain.handle("project:list", async () => {
    return projectService.list(LOCAL_USER);
  });

  ipcMain.handle("project:get", async (_event, id: string) => {
    return projectService.get(LOCAL_USER, id);
  });

  ipcMain.handle("project:create", async (_event, data: Parameters<ProjectServiceInstance["create"]>[1]) => {
    return projectService.create(LOCAL_USER, data);
  });

  ipcMain.handle(
    "project:update",
    async (_event, id: string, data: Parameters<ProjectServiceInstance["update"]>[2]) => {
      return projectService.update(LOCAL_USER, id, data);
    },
  );

  ipcMain.handle("project:remove", async (_event, id: string) => {
    return projectService.remove(LOCAL_USER, id);
  });
}
