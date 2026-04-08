import { ipcMain } from "electron";

import type { UserServiceInstance } from "@zapvol/backend";

const LOCAL_USER = "local-user";

export function registerUserHandlers(userService: UserServiceInstance) {
  ipcMain.handle("user:getProfile", async () => {
    return userService.getProfile(LOCAL_USER);
  });

  ipcMain.handle("user:updateProfile", async (_event, data: { name?: string; username?: string }) => {
    return userService.updateProfile(LOCAL_USER, data);
  });

  ipcMain.handle("user:updatePassword", async () => {
    // Desktop local user has no password — no-op
  });

  ipcMain.handle("user:updateAvatar", async (_event, avatar: string) => {
    return userService.updateAvatar(LOCAL_USER, avatar);
  });
}
