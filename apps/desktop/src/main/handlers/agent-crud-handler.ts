import { ipcMain } from "electron";

import type { AgentService } from "@aibuddy/core";

/**
 * Only `agent:list-all` remains on IPC — the rest of agent CRUD is served by the
 * loopback HTTP layer (createApp). `listAll` has no shared route (its web
 * equivalent is the admin-only `/api/admin/agents`).
 */
export function registerAgentCrudHandlers(agentService: AgentService) {
  ipcMain.handle("agent:list-all", async () => {
    return agentService.listAll();
  });
}
