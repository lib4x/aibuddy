import { ipcMain } from "electron";

export function registerMcpHandlers() {
  ipcMain.handle("mcp:listServers", async () => {
    // TODO: query local SQLite
    return [];
  });

  ipcMain.handle("mcp:getServer", async (_event, _id: string) => {
    // TODO: query local SQLite
    return {
      id: _id,
      name: "",
      command: "",
      args: [],
      env: {},
      enabled: false,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
  });

  ipcMain.handle("mcp:addServer", async (_event, _input: unknown) => {
    // TODO: insert into local SQLite
    return {
      id: crypto.randomUUID(),
      name: "",
      command: "",
      args: [],
      env: {},
      enabled: true,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
  });

  ipcMain.handle("mcp:updateServer", async (_event, _id: string, _updates: unknown) => {
    // TODO: update in local SQLite
    return {
      id: _id,
      name: "",
      command: "",
      args: [],
      env: {},
      enabled: true,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
  });

  ipcMain.handle("mcp:removeServer", async (_event, _id: string) => {
    // TODO: delete from local SQLite
  });
}
