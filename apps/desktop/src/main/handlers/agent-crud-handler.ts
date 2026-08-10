import { ipcMain } from "electron";

import type { AgentService } from "@aibuddy/backend";

export function registerAgentCrudHandlers(agentService: AgentService) {
  ipcMain.handle("agent:list", async () => {
    return agentService.list();
  });

  ipcMain.handle("agent:list-all", async () => {
    return agentService.listAll();
  });

  ipcMain.handle("agent:get", async (_event, idOrSlug: string) => {
    return agentService.get(idOrSlug);
  });

  ipcMain.handle("agent:create", async (_event, data: Parameters<AgentService["create"]>[0]) => {
    return agentService.create(data);
  });

  ipcMain.handle("agent:update", async (_event, idOrSlug: string, data: Parameters<AgentService["update"]>[1]) => {
    return agentService.update(idOrSlug, data);
  });

  ipcMain.handle("agent:delete", async (_event, idOrSlug: string) => {
    return agentService.remove(idOrSlug);
  });
}
