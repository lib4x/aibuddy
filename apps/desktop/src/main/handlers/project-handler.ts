import { ipcMain } from "electron";

export function registerProjectHandlers() {
  ipcMain.handle("project:list", async () => {
    // TODO: query local SQLite
    return [];
  });

  ipcMain.handle("project:get", async (_event, _id: string) => {
    // TODO: query local SQLite
    return {
      id: _id,
      name: "",
      description: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
  });

  ipcMain.handle("project:create", async (_event, _data: unknown) => {
    // TODO: insert into local SQLite
    return {
      id: crypto.randomUUID(),
      name: "",
      description: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
  });

  ipcMain.handle("project:update", async (_event, _id: string, _data: unknown) => {
    // TODO: update in local SQLite
    return {
      id: _id,
      name: "",
      description: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
  });

  ipcMain.handle("project:remove", async (_event, _id: string) => {
    // TODO: delete from local SQLite
  });
}
