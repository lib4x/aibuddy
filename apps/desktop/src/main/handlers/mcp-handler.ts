import { ipcMain } from "electron";

import type { McpToolPermission, McpTransportConfig } from "@aibuddy/common";
import type { McpService } from "@aibuddy/core";

const LOCAL_USER = "local-user";

export function registerMcpHandlers(mcpService: McpService) {
  ipcMain.handle("mcp:listServers", async () => {
    return mcpService.listServers(LOCAL_USER);
  });

  ipcMain.handle("mcp:getServer", async (_event, id: string) => {
    return mcpService.getServer(LOCAL_USER, id);
  });

  ipcMain.handle(
    "mcp:addServer",
    async (_event, input: { name: string; displayName: string; transport: McpTransportConfig }) => {
      return mcpService.addServer(LOCAL_USER, input);
    },
  );

  ipcMain.handle(
    "mcp:updateServer",
    async (_event, id: string, updates: { displayName?: string; transport?: McpTransportConfig }) => {
      return mcpService.updateServer(LOCAL_USER, id, updates);
    },
  );

  ipcMain.handle("mcp:setServerEnabled", async (_event, id: string, enabled: boolean) => {
    return mcpService.setServerEnabled(LOCAL_USER, id, enabled);
  });

  ipcMain.handle("mcp:removeServer", async (_event, id: string) => {
    return mcpService.removeServer(LOCAL_USER, id);
  });

  ipcMain.handle("mcp:installServer", async () => {
    return { tools: [] };
  });

  ipcMain.handle("mcp:discoverTools", async () => {
    return [];
  });

  ipcMain.handle("mcp:discoverTransport", async () => {
    return { tools: [] };
  });

  ipcMain.handle("mcp:saveCredential", async () => {
    return { saved: true };
  });

  ipcMain.handle("mcp:deleteCredential", async () => {
    // no-op
  });

  ipcMain.handle("mcp:listServerTools", async (_event, serverId: string) => {
    return mcpService.listServerToolsWithSettings(serverId, LOCAL_USER);
  });

  ipcMain.handle("mcp:refreshServerTools", async (_event, serverId: string) => {
    return mcpService.listServerToolsWithSettings(serverId, LOCAL_USER);
  });

  ipcMain.handle(
    "mcp:updateToolSettings",
    async (_event, serverId: string, settings: { toolName: string; permission: McpToolPermission }[]) => {
      return mcpService.updateToolSettings(LOCAL_USER, serverId, settings);
    },
  );
}
