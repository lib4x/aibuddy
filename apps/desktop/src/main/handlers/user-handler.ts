import { ipcMain } from "electron";

export function registerUserHandlers() {
  ipcMain.handle("user:getProfile", async () => {
    // TODO: read local user profile from SQLite
    return {
      id: "local-user",
      email: "local@zapvol.desktop",
      username: "local",
      name: "Local User",
      avatar: null,
      isInvited: true,
      isVerified: true,
      roles: [],
      primaryAuthMethod: "credentials",
    };
  });

  ipcMain.handle("user:updateProfile", async (_event, _data: unknown) => {
    // TODO: update local user profile in SQLite
    return {
      id: "local-user",
      email: "local@zapvol.desktop",
      username: "local",
      name: "Local User",
      avatar: null,
      isInvited: true,
      isVerified: true,
      roles: [],
      primaryAuthMethod: "credentials",
    };
  });

  ipcMain.handle("user:updatePassword", async (_event, _data: unknown) => {
    // TODO: update local password
  });

  ipcMain.handle("user:updateAvatar", async (_event, _avatar: string) => {
    // TODO: store avatar locally
    return { avatar: _avatar };
  });
}
