import { app, ipcMain } from "electron";

import type { Logger } from "@aibuddy/backend";

import { DEFAULT_BROWSER_BRIDGE_PORT } from "../infra/browser-bridge-server";
import { ensureDesktopPairingToken } from "../infra/browser-pairing";

export function registerBrowserExtensionHandlers(log: Logger) {
  ipcMain.handle("browser-extension:getPairingToken", async () => {
    const token = await ensureDesktopPairingToken(app.getPath("userData"), log);
    return {
      token,
      serverUrl: `ws://127.0.0.1:${DEFAULT_BROWSER_BRIDGE_PORT}`,
    };
  });
}
