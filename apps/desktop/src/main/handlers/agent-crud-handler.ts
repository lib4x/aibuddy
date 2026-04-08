import { ipcMain } from "electron";

import type { AgentServiceInstance } from "@zapvol/backend";

export function registerAgentCrudHandlers(agentService: AgentServiceInstance) {
  ipcMain.handle("agent:list", async () => {
    return agentService.list();
  });

  ipcMain.handle("agent:get", async (_event, idOrSlug: string) => {
    return agentService.get(idOrSlug);
  });

  ipcMain.handle("agent:create", async (_event, data: Parameters<AgentServiceInstance["create"]>[0]) => {
    return agentService.create(data);
  });

  ipcMain.handle(
    "agent:update",
    async (_event, idOrSlug: string, data: Parameters<AgentServiceInstance["update"]>[1]) => {
      return agentService.update(idOrSlug, data);
    },
  );

  ipcMain.handle("agent:delete", async (_event, idOrSlug: string) => {
    return agentService.remove(idOrSlug);
  });
}
